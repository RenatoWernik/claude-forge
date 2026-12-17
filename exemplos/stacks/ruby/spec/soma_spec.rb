require_relative "../lib/soma"

RSpec.describe "soma" do
  it "soma dois números" do
    expect(Prova.soma(2, 3)).to eq(5)
  end
end
