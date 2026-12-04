# Flying Wing Reflex Stability and Pitch Trim

## Why Standard Cambered Airfoils Cannot Trim a Tailless Plank
Conventional positively cambered airfoils (e.g., **Clark Y**, **NACA 4412**, **E423**) generate a negative zero-lift pitching moment coefficient ($C_{m,0} < 0$, typically $-0.05$ to $-0.18$), meaning they exert a nose-down pitching torque around the quarter-chord aerodynamic center. On a conventional airplane, the horizontal tail generates a balancing download ($l_h$ aft of CG) to achieve positive trim equilibrium at positive lift.

Without a horizontal tail, a tailless aircraft must achieve trim solely with the wing itself:
1. To satisfy static longitudinal stability, the CG must sit ahead of the wing aerodynamic center ($SM > 0$, typically $4\%\text{--}8\%$ MAC on flying wings—much tighter than tailed designs!).
2. For positive lift ahead of the CG to produce a nose-down moment around the CG, static stability requires $C_{m,0} > 0$ (or at least $C_{m,\text{ac}} \ge 0$ at trim) so the trim curve $C_m(\alpha)$ has negative slope and crosses $C_m = 0$ at a positive cruise $\alpha$ and positive $C_L$.

## Reflex Airfoil Geometry
A **reflex airfoil** bends the mean camber line upward near the trailing edge ($x/c \approx 0.75\text{--}1.00$), creating mild negative aft loading that pitches the nose upward ($C_{m,0} \approx +0.01$ to $+0.05$):
- **Classic RC Reflex Examples:** **MH 45**, **MH 60**, **MH 62**, **S5010**, **S5020**, **PW51**, **EH 1.5/9.0**, **NACA 23112** (5-digit reflexed).
- **Trade-off:** Reflex camber reduces maximum $C_{l,\max}$ compared to aggressively cambered tailed-wing sections, but eliminates external tail drag and simplifies compact transportable airframes.

## Swept Flying Wings vs. Straight Planks
- **Straight Plank Wings:** Depend entirely on airfoil reflex ($C_{m,0} > 0$) or slight upward elevon reflex deflection to trim cleanly.
- **Swept Flying Wings (e.g., Zagi / Horton / BWB):** Combine moderate sweep ($\Lambda \approx 18^\circ\text{--}30^\circ$) with geometric **washout** (wingtips twisted nose-down by $2^\circ\text{--}5^\circ$ relative to the root). Because the washed-out tips sit aft of the CG, they act like an integrated distributed horizontal tail, allowing milder airfoil reflex (or low-$|C_m|$ sections like MH 45 / MH 60) while also preventing tip stall.
