package game

import (
	"fmt"
	"math"
)

const (
	CrashTree = iota
	CrashRock
	CrashImpact
	CrashRotation
	CrashWall
)

func b2f(b bool) float32 {
	if b {
		return 1
	}
	return 0
}

var debugCrash = false

const (
	gravity    = 9.81
	sidecutRad = 16.0  // sidecut radius of the ski, metres
	maxEdgeRad = 0.92  // how far the boot can roll the ski onto its edge
	muSnowHard = 0.043 // kinetic friction: cold groomed snow
	muSnowSoft = 0.105 // powder and slush
	muEdgeHard = 1.02  // how much side force a sharp edge holds
	muEdgeSoft = 0.55  // soft snow lets the edge wash out
	// 0.5 * air density * drag area / rider mass, upright
	dragK = 0.5 * 1.225 * 0.52 / 80.0
)

func approach(a, b, step float32) float32 {
	if a < b {
		return minf(a+step, b)
	}
	return maxf(a-step, b)
}

// stepSnow is the ski model. Sidecut geometry sets the carve radius, the edge
// only holds the side force the snow can give back, and the remainder is slip:
// a washed-out ski turns slower and scrubs speed, exactly like the real thing.
func (g *Game) stepSnow(in Input, turn float32, n V3, off, dt float32) {
	sk := &g.Sk
	spd := sk.Vel.Len()

	edgeT := turn * maxEdgeRad
	if in.Down {
		edgeT = 0
	}
	sk.Edge = approach(sk.Edge, edgeT, 7.0*dt)

	ce := absf(cosf(sk.Edge))
	if ce < 0.34 {
		ce = 0.34
	}
	radius := sidecutRad * ce

	muE := lerpf(muEdgeHard, muEdgeSoft, off)
	if in.Down {
		muE *= 0.6
	}
	maxLat := muE * gravity * n.Y
	// the turn the ski geometry asks for against the turn the snow can hold
	omega := float32(0)
	hold := float32(1)
	if absf(sk.Edge) > 0.01 && spd > 0.4 {
		omega0 := spd / radius
		omega = minf(omega0, maxLat/spd)
		if omega > 2.4 {
			omega = 2.4
		}
		// whatever the edge cannot hold becomes slip
		hold = clamp(omega/omega0, 0, 1)
		sk.Heading += signf(sk.Edge) * omega * dt
	}
	sk.Grip = hold

	fwd := V(cosf(sk.Heading), 0, sinf(sk.Heading))
	fwd = fwd.Sub(n.Mul(fwd.Dot(n)))
	if fwd.Len() < 0.05 {
		fwd = V(1, 0, 0)
	}
	fwd = fwd.Norm()
	side := fwd.Cross(n).Norm()

	vF := sk.Vel.Dot(fwd)
	vS := sk.Vel.Dot(side)

	// a biting edge kills sideways drift, a sliding ski keeps it
	gripK := lerpf(13.0, 2.1, 1-hold)
	if in.Down {
		gripK = 1.7
	}
	vS *= float32(math.Exp(float64(-gripK * dt)))
	if absf(vS) < 0.04 {
		vS = 0
	}

	acc := V(0, -gravity, 0)
	acc = acc.Sub(n.Mul(acc.Dot(n)))

	mu := lerpf(muSnowHard, muSnowSoft, off)
	if in.Down {
		mu = 0.55
	}
	if absf(vF) > 0.4 {
		acc = acc.Sub(fwd.Mul(mu * gravity * n.Y * signf(vF)))
		if hold < 0.99 {
			// a sliding edge scrubs speed, but the slip itself is already in vS
			acc = acc.Sub(fwd.Mul((1 - hold) * 0.10 * gravity * n.Y * signf(vF)))
		}
	}

	if spd > 0.5 {
		cd := float32(1)
		switch {
		case in.Up:
			cd = 0.58
		case in.Down:
			cd = 1.65
		case in.Grab:
			cd = 1.45
		}
		acc = acc.Add(sk.Vel.Mul(-dragK * cd * spd))
	}

	sk.Vel = fwd.Mul(vF).Add(side.Mul(vS)).Add(acc.Mul(dt))

	// keep the rider moving when nearly stopped
	if spd < 2.6 && !in.Down {
		sk.Vel = sk.Vel.Add(fwd.Mul(2.6 * dt))
	}

	scrub := 1 - hold
	sk.Skid = clamp(scrub*2.0+absf(sk.Edge)*0.55*clamp(spd/22, 0, 1), 0, 1.4)

	bank := float32(0)
	if spd > 2.5 && omega > 0.01 {
		bank = clamp(float32(math.Atan(float64(spd*omega/gravity))), 0, 1.15)
	}
	sk.Bank = lerpf(sk.Bank, bank*signf(sk.Edge), clamp(9*dt, 0, 1))
}

// stepAir is momentum, not script: the rider applies torque, and once the
// input stops the spin carries on until air drag bleeds it off.
func (g *Game) stepAir(in Input, turn float32, dt float32) {
	sk := &g.Sk
	sk.AirT += dt

	sk.SpinRate += turn * 1500 * dt
	damp := float32(2.6)
	if turn == 0 {
		damp = 9.0
	}
	if in.Grab {
		damp *= 1.5
	}
	sk.SpinRate *= 1 - clamp(damp*dt, 0, 0.45)
	sk.SpinRate = clamp(sk.SpinRate, -560, 560)
	sk.Spin += sk.SpinRate * dt

	flipIn := b2f(in.Down) - b2f(in.Up)
	sk.FlipRate += flipIn * 1150 * dt
	fd := float32(2.4)
	if flipIn == 0 {
		fd = 7.5
	}
	sk.FlipRate *= 1 - clamp(fd*dt, 0, 0.45)
	sk.FlipRate = clamp(sk.FlipRate, -380, 380)
	sk.Flip += sk.FlipRate * dt

	spd := sk.Vel.Len()
	if spd > 0.5 {
		cd := float32(1.05)
		switch {
		case in.Up:
			cd = 0.82
		case in.Grab:
			cd = 1.35
		}
		sk.Vel = sk.Vel.Add(sk.Vel.Mul(-dragK * cd * spd * dt))
	}
	sk.Vel.Y -= gravity * dt
	if in.Grab {
		sk.GrabHold += dt
	}
	sk.Susp *= float32(math.Exp(float64(-6 * dt)))
}

func (g *Game) stepSkier(in Input, dt float32) {
	sk := &g.Sk
	if sk.CrashT > 0 {
		sk.CrashT -= dt
		sk.Tumble += dt * 9
		sk.CrashVel.Y -= gravity * dt
		sk.Pos = sk.Pos.Add(sk.CrashVel.Mul(dt))
		if gh := g.W.H(sk.Pos.X, sk.Pos.Z); sk.Pos.Y < gh {
			sk.Pos.Y = gh
			sk.CrashVel = V(sk.CrashVel.X*0.6, 0, sk.CrashVel.Z*0.6)
		}
		if sk.CrashT <= 0 {
			g.respawn()
		}
		return
	}

	// a bar takes over from the snow for as long as the skis are on it
	if sk.Rail >= 0 {
		g.stepRail(in, dt)
		return
	}

	sk.JumpCD = maxf(0, sk.JumpCD-dt)
	turn := b2f(in.Right) - b2f(in.Left)

	n := g.W.Normal(sk.Pos.X, sk.Pos.Z)
	off := sstep(20, 42, absf(sk.Pos.Z))

	if sk.Air {
		g.stepAir(in, turn, dt)
	} else {
		g.stepSnow(in, turn, n, off, dt)
		if in.Jump && sk.JumpCD <= 0 {
			sk.JumpCD = 0.45
			sk.Vel = sk.Vel.Add(n.Mul(4.4))
			sk.Air = true
			sk.AirT = 0
			sk.Spin, sk.Flip = 0, 0
			sk.SpinRate, sk.FlipRate = 0, 0
		}
	}

	nx := sk.Pos.X + sk.Vel.X*dt
	nz := sk.Pos.Z + sk.Vel.Z*dt
	ny := sk.Pos.Y + sk.Vel.Y*dt
	gh := g.W.H(nx, nz)

	if ny <= gh+0.02 {
		n2 := g.W.Normal(nx, nz)
		impact := maxf(0, -sk.Vel.Dot(n2))
		wasAir := sk.Air
		sk.Pos = V(nx, gh, nz)
		sk.Vel = sk.Vel.Sub(n2.Mul(sk.Vel.Dot(n2)))
		sk.Air = false
		if wasAir {
			g.land(n2, impact)
		}
		// a near-vertical face is a cliff, not a surface you can ride
		if n2.Y < 0.35 && sk.Vel.Len() > 4 && sk.CrashT == 0 {
			g.crash(CrashWall)
			return
		}
		sk.GrabHold = 0
		if impact > 0 {
			sk.Susp = clamp(sk.Susp+impact*0.045, 0, 1)
		}
	} else {
		gap := ny - gh
		// only the arc itself decides: if the snow falls away faster than the
		// rider, the skis leave it. A few centimetres of chatter is smoothed.
		tol := float32(0.035)
		if !sk.Air && gap < tol {
			// the skis stay glued over gentle rollers instead of popping
			sk.Pos = V(nx, gh, nz)
			sk.Vel = sk.Vel.Sub(n.Mul(sk.Vel.Dot(n)))
		} else {
			sk.Pos = V(nx, ny, nz)
			if !sk.Air {
				sk.Air = true
				sk.AirT = 0
				sk.Spin, sk.Flip = 0, 0
				sk.SpinRate, sk.FlipRate = 0, 0
			}
		}
	}

	if sk.Pos.Z > 210 {
		sk.Pos.Z = 210
		sk.Vel.Z = -absf(sk.Vel.Z) * 0.3
	} else if sk.Pos.Z < -210 {
		sk.Pos.Z = -210
		sk.Vel.Z = absf(sk.Vel.Z) * 0.3
	}

	// a bar under the skis takes over from the snow
	if sk.CrashT == 0 && g.tryRail() {
		return
	}

	// visual pose. Lean and steer are springs rather than direct lerps, so the
	// weight shift rolls into a turn and settles out of it instead of snapping
	// to the key state.
	sk.Susp *= float32(math.Exp(float64(-5.5 * dt)))
	targetLean := -turn * 0.85 * clamp(sk.Vel.Len()/16, 0, 1)
	sk.LeanV += (targetLean-sk.Lean)*170*dt - sk.LeanV*19*dt
	sk.Lean += sk.LeanV * dt
	sk.Lean = clamp(sk.Lean, -1.1, 1.1)
	sk.SteerV += (turn-sk.Steer)*150*dt - sk.SteerV*20*dt
	sk.Steer += sk.SteerV * dt
	sk.Steer = clamp(sk.Steer, -1.3, 1.3)
	tc := 0.18 + 0.55*sk.Susp
	if in.Up {
		tc = 0.34
	}
	if sk.Air {
		tc = 0.20 + 0.18*sk.GrabHold
	}
	sk.Crouch = lerpf(sk.Crouch, tc, clamp(6*dt, 0, 1))
	sk.Tuck = lerpf(sk.Tuck, b2f(in.Up)*0.8, clamp(5*dt, 0, 1))
	airT := float32(0)
	if sk.Air || sk.AirT < 0.25 {
		airT = clamp(sk.AirT/0.18, 0, 1)
	}
	sk.Air01 = lerpf(sk.Air01, airT, clamp(8*dt, 0, 1))

	if sk.CrashT == 0 && !sk.Air {
		g.checkProps()
	}
	if !sk.Air && sk.CrashT == 0 && sk.Vel.Len() > 7 && g.W.Normal(sk.Pos.X, sk.Pos.Z).Y > 0.9 {
		g.SafeT += dt
		if g.SafeT > 0.3 {
			g.SafeT = 0
			g.SafeP = sk.Pos
		}
	}
	if sk.CrashT == 0 {
		if !sk.Air && sk.Vel.Len() < 1.5 {
			sk.Stuck += dt
			if sk.Stuck > 1.1 {
				g.respawn()
				return
			}
		} else {
			sk.Stuck = 0
		}
	}
}

func (g *Game) checkProps() {
	sk := &g.Sk
	b := g.W.propsBucket(sk.Pos.X)
	for _, packed := range b {
		kind := packed >> 24
		idx := packed & 0xffffff
		var p *Prop
		if kind == 0 {
			p = g.W.TreeAt(idx)
		} else {
			p = g.W.RockAt(idx)
		}
		dx := p.X - sk.Pos.X
		dz := p.Z - sk.Pos.Z
		rr := p.Radius + 0.45
		if dx*dx+dz*dz < rr*rr {
			if kind == 0 {
				g.crash(CrashTree)
			} else {
				g.crash(CrashRock)
			}
			return
		}
	}
}

func (g *Game) land(n V3, slam float32) {
	sk := &g.Sk
	spinErr := absf(angleDiff(sk.Spin, 0))
	flipErr := absf(angleDiff(sk.Flip, 0))
	attempted := absf(sk.Spin) > 90 || absf(sk.Flip) > 90
	// height is only a problem if the legs cannot absorb it, or the rotation
	// left the skis pointing somewhere other than the direction of travel
	hard := slam > 16.5 || (sk.AirT > 0.9 && slam > 11)
	badRot := attempted && (spinErr > 52 || flipErr > 60)
	crossed := false
	if sk.Vel.Len() > 2 {
		travel := float32(math.Atan2(float64(sk.Vel.Z), float64(sk.Vel.X))) * 57.29578
		crossed = absf(angleDiff(sk.Heading*57.29578, travel)) > 62 && slam > 5
	}
	if hard || badRot || crossed {
		if debugCrash {
			println("CRASH x=", int(g.Sk.Pos.X), "slam=", int(slam*10), "airT=", int(g.Sk.AirT*100), "rot=", int(spinErr), int(flipErr), "crossed=", crossed)
		}
		switch {
		case badRot:
			g.crash(CrashRotation)
		case crossed:
			g.crash(CrashRotation)
		default:
			g.crash(CrashImpact)
		}
		return
	}
	sk.Susp = clamp(sk.Susp+slam*0.05, 0, 1)
	if slam > 4 {
		g.Shake = maxf(g.Shake, minf(slam*0.07, 0.95))
	}
	sk.Vel = sk.Vel.Mul(clamp(1-slam*0.005, 0.84, 1))
	if sk.AirT > g.Run.BestAir {
		g.Run.BestAir = sk.AirT
	}
	name, pts := trickName(sk.Spin, sk.Flip, sk.GrabHold)
	if name != "" {
		sketchy := spinErr > 24 || flipErr > 28
		if sketchy {
			pts *= 0.45
		}
		g.award(name, pts, sketchy, sk.AirT)
	}
	if slam > 3.5 {
		g.burst(sk.Pos, int(18+slam*1.6))
	}
}

func (g *Game) award(name string, pts float64, sketchy bool, airT float32) {
	g.Chain = minf(g.Chain+0.2, 4.0)
	total := pts * float64(g.Chain)
	g.Run.Score += total
	g.Run.Tricks++
	sub := fmt.Sprintf("+%.0f   x%.1f", total, g.Chain)
	if sketchy {
		sub = "SKETCHY  " + sub
	}
	g.Msg = Msg{Title: name, Sub: sub, Pts: total, T: 2.7}
}

func (g *Game) crash(code int) {
	if code >= 0 && code < len(g.CrashBy) {
		g.CrashBy[code]++
	}
	sk := &g.Sk
	sk.CrashT = 1.85
	sk.Tumble = 0
	sk.CrashVel = sk.Vel.Mul(0.5).Add(V(0, 4.2, 0))
	sk.Air = false
	sk.Rail = -1
	sk.GrabHold = 0
	sk.Spin, sk.Flip = 0, 0
	sk.SpinRate, sk.FlipRate = 0, 0
	g.Run.Crashes++
	g.Chain = 1
	g.Msg = Msg{Title: "WIPEOUT", Sub: "GET UP", T: 1.9}
	g.Shake = 1.1
	g.burst(sk.Pos, 30)
}

func (g *Game) respawn() {
	sk := &g.Sk
	p := g.SafeP
	if p.X < sk.Pos.X-80 || p.X > sk.Pos.X-30 || p.X < 24 {
		p = V(maxf(24, sk.Pos.X-40), 0, clamp(sk.Pos.Z*0.5, -16, 16))
		p.Y = g.W.H(p.X, p.Z)
	}
	x, z := p.X, p.Z
	sk.Pos = V(x, g.W.H(x, z)+0.04, z)
	n := g.W.Normal(x, z)
	v := V(9, 0, 0)
	v = v.Sub(n.Mul(v.Dot(n)))
	sk.Vel = v
	sk.Heading = 0
	sk.Air = false
	sk.AirT = 0
	sk.CrashT = 0
	sk.Tumble = 0
	sk.Rail = -1
	sk.GrabHold = 0
	sk.LeanV, sk.SteerV = 0, 0
	sk.Crouch = 0.35
	sk.Spin, sk.Flip = 0, 0
	sk.SpinRate, sk.FlipRate = 0, 0
	sk.Stuck = 0
	g.Trail = g.Trail[:0]
	g.snapCamera()
}

// trickName turns accumulated rotation into an arcade trick name and base points.
func trickName(spin, flip, grab float32) (string, float64) {
	steps := int(math.Round(float64(absf(spin) / 180)))
	if steps > 6 {
		steps = 6
	}
	flips := int(math.Round(float64(absf(flip) / 360)))
	if flips > 3 {
		flips = 3
	}
	if steps == 0 && flips == 0 && grab < 0.22 {
		return "", 0
	}
	name := ""
	pts := float64(0)
	switch {
	case flips == 0:
		name = fmt.Sprintf("%d", steps*180)
		pts = float64(steps) * 95
	case steps == 0:
		dir := "BACKFLIP"
		if flip < 0 {
			dir = "FRONTFLIP"
		}
		switch flips {
		case 1:
			name = dir
		case 2:
			name = "DOUBLE " + dir
		default:
			name = "TRIPLE " + dir
		}
		pts = float64(flips) * 280
	default:
		lead := "CORK"
		if flip > 0 && absf(spin) > absf(flip)*0.9 {
			lead = "MISTY"
		}
		if flip < 0 {
			lead = "RODEO"
		}
		if flips > 1 {
			lead = "DOUBLE " + lead
		}
		name = fmt.Sprintf("%s %d", lead, steps*180)
		pts = float64(flips)*280 + float64(steps)*95
	}
	if grab > 0.22 {
		name += " GRAB"
		pts += 120 + float64(grab)*60
	}
	return name, pts
}

// SetCrashDebug prints landing diagnostics for the preview tool.
func SetCrashDebug(on bool) { debugCrash = on }
