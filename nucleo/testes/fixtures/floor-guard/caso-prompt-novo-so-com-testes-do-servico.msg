feat(triagem): sem faixa de prioridade; a prioridade diferente da declarada leva motivo e o registo guarda as duas

- esquema e regra 7 da triagem: qualquer prioridade inteira positiva, escrita em texto; `motivo_da_prioridade` obrigatório quando difere da `prioridade_declarada` do pedido (dado interno, que o serviço passa ao modelo e grava na classificação);
- método da triagem v2 (o v1 publicado não muda): o modelo escolhe a prioridade pelo conteúdo do pedido e vê a `prioridade_declarada`;
- spec e GLOSSARY emendados.

Checagem: projeto/backend/tests/test_triagem_esquema.py::test_regra_7_uma_prioridade_diferente_da_declarada_diz_porque; projeto/backend/tests/test_triagem.py::test_uma_prioridade_diferente_da_declarada_pede_o_motivo_e_o_registo_fica_com_as_duas
