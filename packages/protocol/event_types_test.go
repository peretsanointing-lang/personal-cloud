package protocol

import "testing"

// TestAllEventTypesCoversCatalogue pins the stream helper to the ten
// documented domain types: every entry must be valid, and every valid
// type must be listed exactly once.
func TestAllEventTypesCoversCatalogue(t *testing.T) {
	all := AllEventTypes()
	if len(all) != 10 {
		t.Fatalf("AllEventTypes() has %d entries, want 10", len(all))
	}
	seen := make(map[EventType]int, len(all))
	for _, typ := range all {
		if !typ.Valid() {
			t.Errorf("AllEventTypes() contains invalid type %q", typ)
		}
		seen[typ]++
	}
	for typ, n := range seen {
		if n != 1 {
			t.Errorf("type %q listed %d times, want once", typ, n)
		}
	}
}
