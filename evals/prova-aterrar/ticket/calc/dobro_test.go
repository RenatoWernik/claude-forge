package calc

import "testing"

func TestDobro(t *testing.T) {
	for _, x := range []int{-3, 0, 7} {
		if got := Dobro(x); got != 2*x {
			t.Errorf("Dobro(%d) = %d, quer %d", x, got, 2*x)
		}
	}
}
