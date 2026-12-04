# Reynolds Number Regimes in RC & Small UAV Aerodynamics

## Definition and Physical Meaning
The chord Reynolds number quantifies the ratio of inertial forces to viscous forces:
$$Re = \frac{\rho V c}{\mu} = \frac{V c}{\nu}$$
At sea level ISA ($\nu = 1.48 \times 10^{-5}\ \text{m}^2/\text{s}$), a typical 20 cm chord RC wing flying at 15 m/s operates around $Re \approx 2.0 \times 10^5$, an order of magnitude lower than manned general-aviation wings ($Re \approx 3 \times 10^6\text{--}10^7$).

## Key Low-Reynolds-Number Regimes
### 1. Ultra-Low Reynolds Regime ($Re < 50{,}000$)
Common in micro air vehicles (MAVs), indoor flyers, and small ornithopters. Viscous forces dominate; thick airfoils (>10% thickness) suffer premature laminar separation without reattachment, causing severe $L/D$ degradation and hysteresis. Thin circular-arc, flat-plate, or specialized MAV sections (<6% thickness) with modest camber perform best.

### 2. Critical Laminar Separation Bubble Regime ($50{,}000 \le Re \le 300{,}000$)
This is the heart of RC gliders (DLG, F3K, F5J), electric trainers, and small autonomous UAVs (including airfoils like **SD7037**, **S3021**, **AG25**, and **RG15**):
- The laminar boundary layer separates in an adverse pressure gradient, transitions to turbulence in the free shear layer, and reattaches downstream as a turbulent boundary layer—forming a **laminar separation bubble (LSB)**.
- Below $Re \approx 100{,}000$, long bubbles thicken the wake, increase $C_d$, and can cause non-linear kinks in the $C_l(\alpha)$ curve.
- Moderate thickness (7–10%) and tailored upper-surface pressure recovery ramps minimize bubble drag. Thin trip strips (turbulators) ahead of the bubble are sometimes used to force earlier transition and prevent bubble burst.

### 3. Transitional RC / Large UAV Regime ($300{,}000 < Re \le 1{,}000{,}000$)
Typical of large-scale aerobatic aircraft, heavy-lift SAE Aero Design cargo wings, and fast F3B/slope racers. Separation bubbles shrink rapidly, thick high-lift airfoils (**E423**, **FX 63-137**, **Goe 506**, **NACA 4412**) sustain high $C_{l,\max}$ cleanly, and maximum $L/D$ rises significantly.

### 4. High Reynolds Regime ($Re > 1{,}000{,}000$)
Full-scale aircraft regime where turbulent boundary layers dominate most of the chord and skin friction scales smoothly downward with $Re^{-1/5}$.
