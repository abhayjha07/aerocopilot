# Viscous vs. Inviscid Flow in Low-Speed Airfoil Aerodynamics

## Inviscid Potential Flow Foundations
Inviscid flow models neglect fluid viscosity ($\mu = 0$). Under thin-airfoil theory and panel methods (such as inviscid Hess-Smith or vortex panel solvers), lift arises strictly from circulation around the airfoil satisfying the Kutta condition at the trailing edge. Inviscid theory accurately predicts the lift-curve slope ($dC_l/d\alpha \approx 2\pi\ \text{rad}^{-1} \approx 0.1097\ \text{deg}^{-1}$) and zero-lift angle of attack ($\alpha_0$) at moderate angles of attack, as well as the aerodynamic center near the quarter-chord ($x/c \approx 0.25$). However, because d'Alembert's paradox holds in steady two-dimensional potential flow without separation, inviscid solvers predict zero profile drag ($C_d = 0$) and cannot predict maximum lift coefficient ($C_{l,\max}$) or stall.

## Viscous Boundary Layer Effects
Real airflow around RC and UAV wings is governed by the viscous boundary layer along the upper and lower airfoil surfaces:
1. **Skin Friction Drag:** Viscosity creates shear stress at the wall. Laminar boundary layers exhibit substantially lower skin friction than turbulent boundary layers, motivating laminar-flow airfoils with favorable pressure gradients over the forward 40–60% of chord.
2. **Pressure (Form) Drag and Boundary Layer Separation:** Aft of the suction peak, the boundary layer encounters an adverse pressure gradient ($dp/dx > 0$). A laminar boundary layer carries low momentum near the wall and separates easily, whereas a turbulent boundary layer mixes higher-momentum outer flow inward and resists separation much longer.
3. **Stall Behavior:** As angle of attack increases, the separation point moves forward toward the leading edge (trailing-edge stall on thick cambered sections) or bursts abruptly near the nose (leading-edge stall on thin sections), capping $C_{l,\max}$ and increasing pressure drag sharply.

## Transition Modeling ($N_{\text{crit}}$) in NeuralFoil and XFoil
Both XFoil and its neural surrogate NeuralFoil model natural laminar-to-turbulent transition using the $e^N$ envelope method parameterized by $N_{\text{crit}}$:
- **Sailplanes & smooth molded composite wings:** $N_{\text{crit}} \approx 11\text{--}14$ (delayed transition, wider laminar drag bucket, higher sensitivity to laminar separation bubbles).
- **Clean wind tunnel / typical film-covered balsa or foam RC wings:** $N_{\text{crit}} \approx 9$ (standard default).
- **Rough surfaces, exposed servos, or turbulent propwash:** $N_{\text{crit}} \approx 4\text{--}7$ (earlier transition, slightly higher minimum $C_d$, reduced separation bubble hysteresis).
