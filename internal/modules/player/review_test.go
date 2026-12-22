package player

import "testing"

func TestSharedNetworks(t *testing.T) {
	a := &Player{IPAddresses: []IPEntry{{IPAddress: "192.0.2.1"}, {IPAddress: "::ffff:192.0.2.1"}, {IPAddress: "192.0.2.2", Proxy: true}, {IPAddress: "127.0.0.1"}, {IPAddress: "invalid"}}}
	b := &Player{IPAddresses: []IPEntry{{IPAddress: "192.0.2.1"}, {IPAddress: "192.0.2.2"}, {IPAddress: "127.0.0.1"}, {IPAddress: "invalid"}}}
	if shared, direct := sharedNetworks(a, b); shared != 2 || direct != 1 {
		t.Fatalf("shared %d direct %d", shared, direct)
	}
	b.IPAddresses[0].Hosting = true
	if _, direct := sharedNetworks(a, b); direct != 0 {
		t.Fatal("hosting or proxy used for direct link")
	}
}

func TestOrbitalCatalogFallback(t *testing.T) {
	types := DefaultPunishmentTypes()
	if len(types) != 18 {
		t.Fatalf("expected 18 rules, got %d", len(types))
	}
	for i, pt := range types {
		if pt.Ordinal != i || pt.Category != []string{"Administrative", "Social", "Gameplay"}[i/6] {
			t.Fatalf("invalid category or ordinal for #%d", i)
		}
		if i < 6 {
			continue
		}
		for _, severity := range []string{"low", "regular", "severe"} {
			for _, tier := range []string{"first", "medium", "habitual"} {
				d := pt.GetDurationDetail(severity, tier)
				if d == nil {
					t.Fatalf("missing step #%d %s %s", i, severity, tier)
				}
				switch d.Type {
				case "ban", "mute":
					if d.Value <= 0 || (d.Unit != "minutes" && d.Unit != "hours" && d.Unit != "days") {
						t.Fatalf("invalid step #%d: %v", i, d)
					}
				case "permanent_ban", "permanent_mute", "kick", "warn", "blacklist":
				default:
					t.Fatalf("unknown type %s", d.Type)
				}
			}
		}
	}
}
