package api

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/phaladamou/personal-cloud/packages/protocol"
	controller "github.com/phaladamou/personal-cloud/services/workspace-controller"
)

// eventsEnv wires the API over a shared bus the test can publish to.
type eventsEnv struct {
	srv   *httptest.Server
	bus   *protocol.EventBus
	token string
}

func newEventsEnv(t *testing.T) *eventsEnv {
	t.Helper()
	store, err := controller.NewFileStore(filepath.Join(t.TempDir(), "ws.json"))
	if err != nil {
		t.Fatalf("NewFileStore: %v", err)
	}
	bus := protocol.NewEventBus()
	ctrl := controller.NewController(store, &controller.FakeBackend{}, bus)
	authSvc, token := newTestAuth(t)
	srv := httptest.NewServer(NewServer(ctrl, WithAuth(authSvc), WithEventBus(bus)))
	t.Cleanup(srv.Close)
	return &eventsEnv{srv: srv, bus: bus, token: token}
}

// openStream connects to /v1/events and waits for the `: connected`
// marker, so later publishes cannot race the subscription.
func openStream(t *testing.T, url string) (*http.Response, *bufio.Reader) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET events: %v", err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET events: got %d, want 200", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("Content-Type = %q, want text/event-stream", ct)
	}
	rd := bufio.NewReader(resp.Body)
	for {
		line, err := rd.ReadString('\n')
		if err != nil {
			t.Fatalf("waiting for : connected: %v", err)
		}
		if strings.TrimSpace(line) == ": connected" {
			return resp, rd
		}
	}
}

// nextData reads stream lines until a data: payload arrives.
func nextData(t *testing.T, rd *bufio.Reader) protocol.Event {
	t.Helper()
	for {
		line, err := rd.ReadString('\n')
		if err != nil {
			t.Fatalf("reading stream: %v", err)
		}
		rest, ok := strings.CutPrefix(line, "data: ")
		if !ok {
			continue
		}
		var ev protocol.Event
		if err := json.Unmarshal([]byte(strings.TrimSpace(rest)), &ev); err != nil {
			t.Fatalf("decode event: %v", err)
		}
		return ev
	}
}

func TestEventsStreamDeliversPublishedEvent(t *testing.T) {
	env := newEventsEnv(t)
	_, rd := openStream(t, env.srv.URL+"/v1/events?token="+env.token)

	ev, err := protocol.NewEvent(protocol.EventWorkspaceCreated, "ws-1",
		map[string]string{"status": "CREATED"})
	if err != nil {
		t.Fatalf("NewEvent: %v", err)
	}
	env.bus.Publish(ev)

	got := nextData(t, rd)
	if got.Type != protocol.EventWorkspaceCreated || got.WorkspaceID != "ws-1" {
		t.Fatalf("streamed %+v, want workspace.created for ws-1", got)
	}
}

func TestEventsStreamFollowsRealControllerAction(t *testing.T) {
	env := newEventsEnv(t)
	_, rd := openStream(t, env.srv.URL+"/v1/events?type=workspace.created&token="+env.token)

	code, body := doJSON(t, env.token, http.MethodPost, env.srv.URL+"/v1/workspaces",
		map[string]string{"user_id": "u", "name": "streamed"})
	if code != http.StatusCreated {
		t.Fatalf("create: got %d (%v), want 201", code, body)
	}
	got := nextData(t, rd)
	if got.Type != protocol.EventWorkspaceCreated {
		t.Fatalf("streamed type %q, want workspace.created", got.Type)
	}
	if id, _ := body["id"].(string); got.WorkspaceID != id {
		t.Fatalf("streamed workspace %q, want %q", got.WorkspaceID, id)
	}
}

func TestEventsStreamFilters(t *testing.T) {
	env := newEventsEnv(t)
	_, rd := openStream(t, env.srv.URL+"/v1/events?type=workspace.started&workspace_id=ws-keep&token="+env.token)

	mustPublish := func(typ protocol.EventType, ws string) {
		t.Helper()
		ev, err := protocol.NewEvent(typ, ws, nil)
		if err != nil {
			t.Fatalf("NewEvent: %v", err)
		}
		env.bus.Publish(ev)
	}
	mustPublish(protocol.EventWorkspaceCreated, "ws-keep") // wrong type
	mustPublish(protocol.EventWorkspaceStarted, "ws-drop") // wrong workspace
	mustPublish(protocol.EventWorkspaceStarted, "ws-keep") // match

	got := nextData(t, rd)
	if got.Type != protocol.EventWorkspaceStarted || got.WorkspaceID != "ws-keep" {
		t.Fatalf("streamed %+v, want workspace.started for ws-keep", got)
	}
}

func TestEventsStreamRejects(t *testing.T) {
	env := newEventsEnv(t)

	// No token at all.
	resp, err := http.Get(env.srv.URL + "/v1/events")
	if err != nil {
		t.Fatalf("GET events: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("no token: got %d, want 401", resp.StatusCode)
	}

	// Unknown ?type= fails loudly instead of streaming silence.
	resp, err = http.Get(env.srv.URL + "/v1/events?type=bogus&token=" + env.token)
	if err != nil {
		t.Fatalf("GET events: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad type: got %d, want 400", resp.StatusCode)
	}
}

func TestEventsStreamNeedsBus(t *testing.T) {
	store, err := controller.NewFileStore(filepath.Join(t.TempDir(), "ws.json"))
	if err != nil {
		t.Fatalf("NewFileStore: %v", err)
	}
	ctrl := controller.NewController(store, &controller.FakeBackend{}, nil)
	authSvc, token := newTestAuth(t)
	srv := httptest.NewServer(NewServer(ctrl, WithAuth(authSvc)))
	defer srv.Close()

	code, _ := doJSON(t, token, http.MethodGet, srv.URL+"/v1/events", nil)
	if code != http.StatusNotImplemented {
		t.Fatalf("no bus: got %d, want 501", code)
	}
}

// TestQueryTokenAuth pins the browser-streaming escape hatch: GET
// requests accept ?token=, while state-changing requests require the
// Authorization header.
func TestQueryTokenAuth(t *testing.T) {
	env := newTestEnv(t)

	resp, err := http.Get(env.srv.URL + "/v1/workspaces?token=" + env.token)
	if err != nil {
		t.Fatalf("GET with ?token=: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET with ?token=: got %d, want 200", resp.StatusCode)
	}

	resp, err = http.Post(env.srv.URL+"/v1/workspaces?token="+env.token,
		"application/json", strings.NewReader(`{"user_id":"u","name":"x"}`))
	if err != nil {
		t.Fatalf("POST with ?token=: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("POST with ?token=: got %d, want 401", resp.StatusCode)
	}
}
