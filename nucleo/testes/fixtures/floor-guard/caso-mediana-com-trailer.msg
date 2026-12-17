fix(testes): a saúde com a trava presa mede a mediana de 3 janelas, não o máximo único

Numa máquina de CPU partilhada um soluço do escalonador somado aos ~250 ms de paragem por pedido
dava 508 ms (ruído sem trava: 170 ms). Cada pedido passa a ter a sua janela; o veredicto é a mediana dos
3 máximos (< 500 ms, o teto mantém-se) mais um máximo absoluto de 1,5 s. Com a espera de 5 s por linha (a regressão
guardada) as 3 janelas dão ~5000 ms e o teste falha. Local: 30/30 verdes.

Checagem: projeto/backend/tests/test_saude_com_trava.py::test_servidor_real_responde_abaixo_de_500ms_durante_3_pedidos_com_a_trava_presa


Limiar-revisto: #12 mediana de 3 janelas, teto de 500 ms mantido, revisto na revisão do orquestrador
