"""Fronteiras de importação do backend (perfil web-python-ts; porta do fronteiras.py do projeto anterior): uma checagem estática, em menos de 1 s,
das regras do fronteiras.json do perfil instalado (forge/perfis/web-python-ts/fronteiras.json; o modelo vem sem regras).

Lê os imports como as guardas AST de tests/critico (absoluto, relativo, `from pacote import modulo`, importlib e __import__).
Só biblioteca padrão; não importa o código da app.
    python forge/perfis/web-python-ts/fronteiras.py [--raiz <dir do repositório>] [--regras <fronteiras.json>] [--backend <pasta>]
O pacote verificado é <raiz>/<backend>/app (backend = "backend" por omissão; o mapa das suítes do perfil usa a mesma pasta).
Saída: 0 sem violações; 5 com violações (cada uma com o porquê e como corrigir); 2 erro de uso.
"""
import ast
import json
import sys
from pathlib import Path


def importados(caminho: Path, rel: Path):
    pacote = list(rel.with_suffix("").parts[:-1])
    for no in ast.walk(ast.parse(caminho.read_text(encoding="utf-8"), str(caminho))):
        if isinstance(no, ast.Import):
            nomes = [a.name for a in no.names]
        elif isinstance(no, ast.ImportFrom):
            base = no.module or ""
            if no.level:
                base = ".".join(pacote[: len(pacote) - (no.level - 1)] + ([no.module] if no.module else []))
            nomes = [base] + [f"{base}.{a.name}" for a in no.names]
        elif (isinstance(no, ast.Call) and no.args and isinstance(no.args[0], ast.Constant) and isinstance(no.args[0].value, str)
              and getattr(no.func, "attr", getattr(no.func, "id", "")) in ("import_module", "__import__")):
            nomes = [no.args[0].value]
        else:
            continue
        yield no.lineno, nomes


def violacoes(app: Path, regras: list[dict]) -> list[str]:
    achados = []
    for caminho in sorted(app.rglob("*.py")):
        rel = caminho.relative_to(app.parent)
        f = rel.as_posix()
        for linha, nomes in importados(caminho, rel):
            for r in regras:
                alvo = r["alvo"]
                if not any(n == alvo or n.startswith(alvo + ".") for n in nomes):
                    continue
                if f in r.get("permitidos", []) or any(f.startswith(p) for p in r.get("permitidos_prefixo", [])):
                    continue
                achados.append(f"{f}:{linha} importa {alvo}, que só pode ser importado por "
                               f"{', '.join(r.get('permitidos', []) + [p + '*' for p in r.get('permitidos_prefixo', [])])}. "
                               f"Porquê: {r['porque']}. Como corrigir: {r['como_corrigir']}.")
    return achados


def main(argv: list[str]) -> int:
    raiz = Path(argv[argv.index("--raiz") + 1]) if "--raiz" in argv else Path.cwd()
    regras_f = Path(argv[argv.index("--regras") + 1]) if "--regras" in argv else Path(__file__).resolve().parent / "fronteiras.json"
    app = raiz / (argv[argv.index("--backend") + 1] if "--backend" in argv else "backend") / "app"
    if not regras_f.is_file() or not app.is_dir():
        print(f"fronteiras: não encontrei {regras_f} ou {app}", file=sys.stderr)
        return 2
    regras = json.loads(regras_f.read_text(encoding="utf-8"))["regras"]
    achados = violacoes(app, regras)
    for a in achados:
        print(f"FRONTEIRA: {a}")
    if not achados:
        print(f"fronteiras: ok ({len(regras)} regras)")
    return 5 if achados else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
