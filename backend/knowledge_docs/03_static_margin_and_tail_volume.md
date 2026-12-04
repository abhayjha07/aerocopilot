# Static Margin and Tail Volume Coefficients

## Longitudinal Static Stability and Static Margin
For an aircraft to be longitudinally statically stable, a nose-up pitch disturbance ($\Delta \alpha > 0$) must produce a restoring nose-down pitching moment ($\Delta C_{m,\text{cg}} < 0$), i.e., $\frac{\partial C_m}{\partial \alpha} < 0$.

- **Neutral Point ($x_{\text{np}}$):** The center-of-gravity location at which $\frac{\partial C_m}{\partial \alpha} = 0$ (neutral longitudinal stability).
- **Mean Aerodynamic Chord (MAC, $\bar{c}$):** Reference chord length of the main wing.
- **Static Margin ($SM$):**
  $$SM = \frac{x_{\text{np}} - x_{\text{cg}}}{\bar{c}}$$

### Recommended RC Static Margin Ranges
- **Trainers & Cargo UAVs:** $10\%\text{--}18\%$ MAC for strong natural pitch stability and forgiving gust recovery.
- **Sport & Thermal Gliders:** $6\%\text{--}12\%$ MAC for balanced efficiency, low trim drag, and crisp thermal centering.
- **3D / Aerobatic Models:** $2\%\text{--}6\%$ MAC for agile pitch authority and minimal elevator input in inverted flight.
- **Negative Static Margin ($x_{\text{cg}} > x_{\text{np}}$):** Statically unstable; impossible to trim stably without active closed-loop flight control.

## Tail Volume Coefficients
Tail volume coefficients provide a dimensionless measure of empennage sizing effectiveness relative to the main wing area ($S$), MAC ($\bar{c}$), and wingspan ($b$):

### Horizontal Tail Volume Coefficient ($V_h$)
$$V_h = \frac{S_h \cdot l_h}{S \cdot \bar{c}}$$
where $S_h$ is horizontal stabilizer area and $l_h$ is the moment arm from wing aerodynamic center (or CG) to tail aerodynamic center.
- **Powered RC Trainers / Cargo:** $V_h \approx 0.45\text{--}0.65$
- **Sailplanes / Thermal Gliders:** $V_h \approx 0.35\text{--}0.50$
- **Aerobatic / Sport:** $V_h \approx 0.30\text{--}0.45$

### Vertical Tail Volume Coefficient ($V_v$)
$$V_v = \frac{S_v \cdot l_v}{S \cdot b}$$
where $S_v$ is vertical fin area and $l_v$ is the moment arm to the vertical tail aerodynamic center.
- **Typical RC Airplanes:** $V_v \approx 0.030\text{--}0.055$ (higher values $0.045\text{--}0.060$ improve spiral/Dutch-roll damping on high-dihedral gliders and twin-boom pushers).
