// Server-Sent Events stream of control-plane domain events.
//
// GET /v1/events subscribes the caller to the workspace controller's
// event bus and streams every published event (workspace lifecycle,
// process output, file changes, snapshots, node connectivity) as SSE.
// Browsers open it with EventSource, which cannot set an Authorization
// header, so the bearer token travels as ?token= (accepted for GET
// requests by the auth guard).
package api

import (
	"fmt"
	"net/http"
	"time"

	"github.com/phaladamou/personal-cloud/packages/protocol"
)

// eventsHeartbeat is the SSE comment interval keeping the stream alive
// through idle periods and proxies.
const eventsHeartbeat = 20 * time.Second

// eventsBuffer bounds queued events per stream. Publishing never blocks
// the controller: a slow consumer drops events past this backlog.
const eventsBuffer = 64

// streamEvents serves GET /v1/events as text/event-stream.
//
// Optional filters: repeated ?type= (unknown names answer 400) and a
// single ?workspace_id=. Each event is sent as a named SSE event whose
// name is the domain type and whose data is the JSON envelope. A
// `: connected` comment marks subscription, then `: ping` heartbeats.
func (s *Server) streamEvents(w http.ResponseWriter, r *http.Request) {
	if s.bus == nil {
		writeError(w, http.StatusNotImplemented, "event bus not configured")
		return
	}
	want, err := parseEventTypes(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	workspaceID := r.URL.Query().Get("workspace_id")

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ctx := r.Context()
	ch := make(chan protocol.Event, eventsBuffer)
	var unsubs []func()
	for _, typ := range want {
		unsub := s.bus.Subscribe(typ, func(e protocol.Event) {
			select {
			case ch <- e:
			default:
				// Slow consumer: drop rather than stall the bus,
				// whose handlers run in the publisher's goroutine.
			}
		})
		unsubs = append(unsubs, unsub)
	}
	defer func() {
		for _, unsub := range unsubs {
			unsub()
		}
	}()

	fmt.Fprintf(w, ": connected\n\n")
	flusher.Flush()

	ticker := time.NewTicker(eventsHeartbeat)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		case ev := <-ch:
			if workspaceID != "" && ev.WorkspaceID != workspaceID {
				continue
			}
			raw, err := ev.Encode()
			if err != nil {
				continue
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.Type, raw)
			flusher.Flush()
		}
	}
}

// parseEventTypes resolves the repeated ?type= filter to subscribed
// types, defaulting to the whole catalogue. Unknown names are rejected
// so a typo fails loudly instead of streaming silence.
func parseEventTypes(r *http.Request) ([]protocol.EventType, error) {
	names := r.URL.Query()["type"]
	if len(names) == 0 {
		return protocol.AllEventTypes(), nil
	}
	out := make([]protocol.EventType, 0, len(names))
	seen := make(map[protocol.EventType]bool, len(names))
	for _, name := range names {
		typ := protocol.EventType(name)
		if !typ.Valid() {
			return nil, fmt.Errorf("unknown event type %q", name)
		}
		if !seen[typ] {
			seen[typ] = true
			out = append(out, typ)
		}
	}
	return out, nil
}
