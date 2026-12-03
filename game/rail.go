package game

import "math"

// A park rail. The bar runs from (X,Y,Z) along +Yaw for Len metres, ending at
// YEnd; Y is the top of the bar, which is the surface the skis ride.
type Rail struct {
	X, Z, Y  float32
	YEnd     float32
	Yaw, Len float32
	Style    int
}

// Rails are set low enough to be caught riding straight at them, the way a
// park rail has a ramp-on at its near end. Style 0 is a pipe, 1 is a flat box.
const (
	railPipe = iota
	railBox
)

const (
	railLateral = 0.66 // how far off the centre line still counts as on it
	railCatch   = 0.55 // how far below the top the skis can still climb onto it
	railSpeed   = 4.0  // below this the rider washes off the bar
)

// dir returns the horizontal direction of the bar.
func (r *Rail) dir() (float32, float32) {
	return cosf(r.Yaw), sinf(r.Yaw)
}

// point is the top of the bar at t in 0..1.
func (r *Rail) point(t float32) V3 {
	dx, dz := r.dir()
	return V(r.X+dx*r.Len*t, r.Y+(r.YEnd-r.Y)*t, r.Z+dz*r.Len*t)
}

// --- world placement -------------------------------------------------------

func (w *World) addRail(x, z, yaw, length float32, style int) {
	r := Rail{X: x, Z: z, Yaw: yaw, Len: length, Style: style}
	dx, dz := cosf(yaw), sinf(yaw)
	ex, ez := x+dx*length, z+dz*length
	h := float32(0.42)
	if style == railBox {
		h = 0.34
	}
	hx, hz := w.H(x, z), w.H(ex, ez)
	// a bar is a straight line, so it has to clear any bump it happens to
	// cross: lift the whole thing until nothing pokes through the middle
	lift := float32(0)
	for i := 0; i <= 20; i++ {
		t := float32(i) / 20
		px, pz := x+dx*length*t, z+dz*length*t
		line := hx + (hz-hx)*t + h
		if need := line - w.H(px, pz); need < lift {
			lift = need
		}
	}
	r.Y = hx + h - lift
	r.YEnd = hz + h - lift
	w.Rails = append(w.Rails, r)
}

// --- geometry --------------------------------------------------------------

// railSlab builds a box section between two points, following whatever
// horizontal direction the bar runs in.
func railSlab(s *Soup, a, b V3, halfW, halfH float32, col uint32) {
	d := b.Sub(a)
	L := d.Len()
	if L < 1e-4 {
		return
	}
	f := d.Mul(1 / L)
	right := f.Cross(V(0, 1, 0))
	if right.Len() < 1e-4 {
		right = V(0, 0, 1)
	}
	right = right.Norm()
	up := V(0, 1, 0)
	p := func(t, r, u float32) V3 {
		base := a.Add(f.Mul(L * t))
		return base.Add(right.Mul(r * halfW)).Add(up.Mul(u * halfH))
	}
	// top, bottom, near side, far side, ends
	s.Quad(p(0, -1, 1), p(1, -1, 1), p(1, 1, 1), p(0, 1, 1), col)
	s.Quad(p(0, -1, -1), p(0, 1, -1), p(1, 1, -1), p(1, -1, -1), col)
	s.Quad(p(0, -1, -1), p(1, -1, -1), p(1, -1, 1), p(0, -1, 1), col)
	s.Quad(p(0, 1, 1), p(1, 1, 1), p(1, 1, -1), p(0, 1, -1), col)
	s.Quad(p(0, -1, -1), p(0, -1, 1), p(0, 1, 1), p(0, 1, -1), col)
	s.Quad(p(1, 1, -1), p(1, 1, 1), p(1, -1, 1), p(1, -1, -1), col)
}

// buildRailSoup bakes one rail, posts and all, in world space. There are only a
// handful of them, so a static bake is cheaper than re-transforming every frame.
func buildRailSoup(w *World, r *Rail) *Soup {
	s := &Soup{Flags: flagDouble}
	a := r.point(0)
	b := r.point(1)
	steel := uint32(0xbcc8d1)

	if r.Style == railPipe {
		// a round pipe with a flat, polished top you can see the length of
		s.Tube(V(a.X, a.Y-0.055, a.Z), V(b.X, b.Y-0.055, b.Z), 0.055, 0.055, 8, steel)
		railSlab(s, V(a.X, a.Y+0.002, a.Z), V(b.X, b.Y+0.002, b.Z), 0.052, 0.008, 0xe0562c)
	} else {
		// a box rail: a wide flat top plate on a dark body
		railSlab(s, V(a.X, a.Y-0.10, a.Z), V(b.X, b.Y-0.10, b.Z), 0.26, 0.075, 0x323d47)
		railSlab(s, V(a.X, a.Y-0.008, a.Z), V(b.X, b.Y-0.008, b.Z), 0.28, 0.012, steel)
		railSlab(s, V(a.X, a.Y+0.006, a.Z), V(b.X, b.Y+0.006, b.Z), 0.10, 0.006, 0xe0562c)
	}
	// end caps read as the lip you ride onto
	s.SphereS(a, 0.072, 0.072, 0.072, 0xd8e2e9)
	s.SphereS(b, 0.072, 0.072, 0.072, 0xd8e2e9)

	// posts down to the snow, with feet so they sit on the surface
	posts := int(r.Len/5) + 1
	for i := 0; i <= posts; i++ {
		t := 0.1 + 0.8*float32(i)/float32(posts)
		p := r.point(t)
		gh := w.H(p.X, p.Z)
		top := p.Y - 0.11
		if top <= gh+0.06 {
			continue
		}
		h := (top - gh) * 0.5
		s.Box(V(p.X, gh+h, p.Z), V(0.05, h, 0.05), 0x39434c)
		s.Box(V(p.X, gh+0.035, p.Z), V(0.15, 0.035, 0.15), 0x2b333a)
	}
	return s
}

// addRails draws the bars near the camera.
func (g *Game) addRails(cam Camera) {
	ident := ATrans(0, 0, 0)
	for i := range g.W.Rails {
		mid := g.W.Rails[i].point(0.5)
		d := mid.Sub(cam.Pos)
		if d.X*d.X+d.Z*d.Z > 260*260 {
			continue
		}
		if d.X*cam.Fwd.X+d.Z*cam.Fwd.Z < -30 {
			continue
		}
		g.R.AddSoup(g.RailMdl[i], ident, 0, 1)
	}
}

// --- grinding --------------------------------------------------------------

// tryRail looks for a bar under the skis and locks onto it. It is deliberately
// forgiving about height and strict about direction: you have to be going down
// the rail, not across it.
func (g *Game) tryRail() bool {
	sk := &g.Sk
	if sk.Rail >= 0 || sk.CrashT > 0 {
		return false
	}
	for i := range g.W.Rails {
		r := &g.W.Rails[i]
		dx, dz := r.dir()
		px := sk.Pos.X - r.X
		pz := sk.Pos.Z - r.Z
		t := (px*dx + pz*dz) / r.Len
		if t < 0.03 || t > 0.97 {
			continue
		}
		lat := px*-dz + pz*dx
		if absf(lat) > railLateral {
			continue
		}
		ry := r.Y + (r.YEnd-r.Y)*t
		if dy := sk.Pos.Y - ry; dy < -railCatch || dy > 0.7 {
			continue
		}
		along := sk.Vel.X*dx + sk.Vel.Z*dz
		if along < railSpeed {
			continue
		}
		side := sk.Vel.X*-dz + sk.Vel.Z*dx
		if absf(side) > along*0.75 {
			continue
		}
		if cosf(sk.Heading)*dx+sinf(sk.Heading)*dz < 0.5 {
			continue
		}
		sk.Rail = i
		sk.RailT = t
		sk.RailTime = 0
		sk.RailSpeed = along
		sk.Air = false
		sk.AirT = 0
		sk.Spin, sk.Flip = 0, 0
		sk.SpinRate, sk.FlipRate = 0, 0
		sk.GrabHold = 0
		sk.Heading = float32(math.Atan2(float64(dz), float64(dx)))
		sk.Vel = V(dx*along, 0, dz*along)
		sk.Pos = r.point(t).Add(V(0, 0.02, 0))
		g.Run.Rails++
		g.Chain = minf(g.Chain+0.1, 4)
		g.Msg = Msg{Title: "LOCKED ON", Sub: "SPACE  POP OFF", T: 1.2}
		g.burst(sk.Pos, 10)
		return true
	}
	return false
}

const (
	railPop = iota
	railOllie
	railFall
)

// leaveRail dismounts, keeps the speed, and scores the slide.
func (g *Game) leaveRail(mode int) {
	sk := &g.Sk
	if sk.Rail < 0 {
		return
	}
	r := &g.W.Rails[sk.Rail]
	dx, dz := r.dir()
	spd := sk.RailSpeed
	name := "RAIL"
	pts := 150.0 + 90.0*float64(minf(sk.RailTime, 3.5))
	if sk.RailTime > 2.0 {
		name = "LONG RAIL"
	}
	sk.Rail = -1
	sk.Air = true
	sk.AirT = 0
	sk.Spin, sk.Flip = 0, 0
	sk.SpinRate, sk.FlipRate = 0, 0
	n := g.W.Normal(sk.Pos.X, sk.Pos.Z)
	switch mode {
	case railOllie:
		name, pts = "RAIL OLLIE", 190.0+60.0*float64(minf(sk.RailTime, 3))
		sk.Vel = V(dx*spd, 0, dz*spd).Add(n.Mul(4.8))
	case railFall:
		sk.Vel = V(dx*spd*0.65, 0, dz*spd*0.65)
		g.Msg = Msg{Title: "OFF THE RAIL", Sub: "KEEP SPEED UP", T: 1.4}
		sk.Pos = sk.Pos.Add(V(0, 0.04, 0))
		return
	default:
		sk.Vel = V(dx*spd, spd*0.10, dz*spd).Add(n.Mul(1.5))
	}
	sk.Pos = sk.Pos.Add(V(0, 0.05, 0))
	g.award(name, pts, false, sk.RailTime)
}

// stepRail advances the rider along the bar.
func (g *Game) stepRail(in Input, dt float32) {
	sk := &g.Sk
	r := &g.W.Rails[sk.Rail]
	sk.RailTime += dt
	g.Run.RailTime += dt

	// gravity pulls along the bar, steel drags a little
	grade := (r.YEnd - r.Y) / r.Len
	sk.RailSpeed += (-gravity*grade*0.65 - 0.45) * dt
	if in.Down {
		sk.RailSpeed -= 5.0 * dt
	}
	if sk.RailSpeed < railSpeed {
		g.leaveRail(railFall)
		return
	}
	sk.RailT += sk.RailSpeed / r.Len * dt
	if sk.RailT >= 1 {
		sk.RailT = 1
		sk.Pos = r.point(1)
		g.leaveRail(railPop)
		return
	}
	if in.Jump {
		g.leaveRail(railOllie)
		return
	}

	dx, dz := r.dir()
	p := r.point(sk.RailT)
	sk.Pos = p.Add(V(0, 0.02, 0))
	sk.Vel = V(dx*sk.RailSpeed, grade*sk.RailSpeed, dz*sk.RailSpeed)
	sk.Heading = float32(math.Atan2(float64(dz), float64(dx)))

	// balance is cosmetic, but it makes a grind read as a balance act
	bias := b2f(in.Right) - b2f(in.Left)
	sk.Bank = lerpf(sk.Bank, -bias*0.45, clamp(7*dt, 0, 1))
	sk.Lean = lerpf(sk.Lean, -bias*0.55, clamp(9*dt, 0, 1))
	sk.LeanV, sk.SteerV = 0, 0
	sk.Steer = lerpf(sk.Steer, bias*0.35, clamp(9*dt, 0, 1))
	sk.Crouch = lerpf(sk.Crouch, 0.44+0.10*minf(sk.RailTime, 1), clamp(7*dt, 0, 1))
	sk.Tuck = lerpf(sk.Tuck, 0, clamp(6*dt, 0, 1))
	sk.Susp *= float32(math.Exp(float64(-6 * dt)))
	sk.Air01 = lerpf(sk.Air01, 0, clamp(9*dt, 0, 1))
	sk.Skid = 0
	sk.Grip = 1
	sk.Edge = lerpf(sk.Edge, 0, clamp(10*dt, 0, 1))
	sk.Stuck = 0

	// steel on steel
	g.Spark += dt * (26 + sk.RailSpeed*1.4)
	for g.Spark >= 1 {
		g.Spark--
		g.spark(sk.Pos, dx, dz, sk.RailSpeed)
	}
}
