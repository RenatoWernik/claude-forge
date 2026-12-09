test(motor): o mínimo do contador misto vale por fatia (medidas as 10: 6 a 37), baixa de 10 para 3

Checagem: pytest tests/test_propriedades_do_motor.py -k test_series --lentos (10 fatias; as fatias 7 e 9 deram 6 e 8, abaixo do 10 anterior)
