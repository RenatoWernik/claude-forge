package calc

import "testing"

func TestSoma(t *testing.T) {
	casos := []struct{ a, b, quer int }{{1, 2, 3}, {-4, 4, 0}, {0, 0, 0}}
	for _, c := range casos {
		if got := Soma(c.a, c.b); got != c.quer {
			t.Errorf("Soma(%d, %d) = %d, quer %d", c.a, c.b, got, c.quer)
		}
	}
}
