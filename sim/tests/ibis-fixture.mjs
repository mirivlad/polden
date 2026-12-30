// Synthetic thresholds deliberately incompatible with the output of the gate.
export const sample = `[IBIS Ver] 5.1
[File Name] test.ibs
[File Rev] 1.0
[Component] К155ЛА3
[Manufacturer] Test
[Pin] signal_name model_name
1 1A A
2 1B B
3 1Y Y
4 2A B
5 2B A
6 2Y Y
7 GND GND
8 3Y Y
9 3A A
10 3B B
11 4Y Y
12 4A A
13 4B B
14 VCC POWER
[Model] A
Model_type Input
Vinl=800mV
Vinh=2.0V
[Model] B
Model_type Input
Vinl=0.7
Vinh=3
[Model] Y
Model_type Output
[Ramp]
dV/dt_r 2.4/2n NA NA
dV/dt_f 2.3/1.5ns NA NA
R_load = 100
[End]`
