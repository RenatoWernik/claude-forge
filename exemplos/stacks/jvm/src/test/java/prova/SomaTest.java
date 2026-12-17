package prova;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class SomaTest {
    @Test
    void somaDeDois() {
        assertEquals(5, Soma.soma(2, 3));
    }
}
