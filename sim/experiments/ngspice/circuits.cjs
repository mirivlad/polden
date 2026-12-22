// Fixed, trusted fixtures only. Each deck uses a single analysis.
const divider = `Divider
V1 input 0 5
R1 input out 1k
R2 out 0 1k
.op`;

function flipflop(mixed, step) {
  const input = mixed ? `V1 input 0 5
R1 input data 1k
C1 data 0 1u ic=0` : 'V1 data 0 pulse(0 5 0.3m 1u 1u 1.6m 5m)';
  return `D flip-flop
${input}
V2 clock 0 pulse(0 5 1.5m 1u 1u 0.1m 1m)
Ain [data clock] [d clk] adc
.model adc adc_bridge(in_low=2 in_high=3)
Aff d clk NULL NULL q NULL ff
.model ff d_dff(ic=0 clk_delay=1u rise_delay=1u fall_delay=1u)
Aout [q] [pin] dac
.model dac dac_bridge(out_low=0 out_high=5 t_rise=1u t_fall=1u)
Rout pin out 100
RL out 0 900
.tran ${step} 3m 0 ${step} uic`;
}

module.exports = {
  divider,
  rc: `RC step
V1 input 0 5
R1 input out 1k
C1 out 0 1u ic=0
.tran 1u 2m 0 1u uic`,
  diode: `Diode sweep
V1 input 0 0
R1 input out 1k
D1 out 0 diode
.model diode D(Is=1e-14 N=1)
.dc V1 0 5 0.05`,
  dff: flipflop(false, '1u'),
  mixed: flipflop(true, '1u'),
  fine: flipflop(true, '0.5u'),
};
