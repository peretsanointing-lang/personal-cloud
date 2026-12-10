package gateway

import (
	"net/http"
	"strings"
	"testing"
)

// TestQueryTokenAuth pins the browser-streaming escape hatch through
// the gateway: GET requests accept ?token= (EventSource and WebSocket
// cannot set headers), while state-changing requests require the
// Authorization header.
func TestQueryTokenAuth(t *testing.T) {
	env := newGatewayEnv(t, stubBackend())

	resp, err := http.Get(env.srv.URL + "/v1/workspaces/ws-1?token=" + env.token)
	if err != nil {
		t.Fatalf("GET with ?token=: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET with ?token=: got %d, want 200", resp.StatusCode)
	}

	resp, err = http.Post(env.srv.URL+"/v1/workspaces/ws-1/stop?token="+env.token,
		"application/json", strings.NewReader(`{}`))
	if err != nil {
		t.Fatalf("POST with ?token=: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("POST with ?token=: got %d, want 401", resp.StatusCode)
	}
}
