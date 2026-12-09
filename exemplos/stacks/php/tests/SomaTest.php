<?php

declare(strict_types=1);

namespace Prova\Testes;

use PHPUnit\Framework\TestCase;

final class SomaTest extends TestCase
{
    public function testSomaDeDois(): void
    {
        $this->assertSame(5, \Prova\Soma::soma(2, 3));
    }
}
