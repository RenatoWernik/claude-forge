using Xunit;

namespace Prova;

public class SomaTestes
{
    [Fact]
    public void SomaDeDois() => Assert.Equal(5, Calculo.Soma(2, 3));
}
