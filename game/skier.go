package game

type SkierPose struct {
	Crouch float32
	Lean   float32
	Steer  float32
	Bank   float32
	Air    float32
	Grab   float32
	Tuck   float32
	Speed  float32
	Crash  float32
	Pole   float32
	T      float32 // clock, for the idle breathing
}

var (
	colJacket  = uint32(0xd8542b)
	colJacketD = uint32(0xa93c18)
	colPants   = uint32(0x262d37)
	colPantsD  = uint32(0x1b2028)
	colBoot    = uint32(0x14181d)
	colBootD   = uint32(0x0d1013)
	colSki     = uint32(0xeef3f7)
	colSkiD    = uint32(0xc9d4dc)
	colSkiTop  = uint32(0xd8542b)
	colSkiBase = uint32(0xf2e9d8)
	colSkiDark = uint32(0x1b2430)
	colPole    = uint32(0x9aa6b0)
	colEdge    = uint32(0x2c343c)
	colGlove   = uint32(0x1b1f24)
	colHelmet  = uint32(0xf1ece0)
	colHelmetD = uint32(0xd8d1c2)
	colGoggle  = uint32(0x101519)
	colLens    = uint32(0x2d4a5e)
	colLensHi  = uint32(0x6f97ad)
	colPack    = uint32(0x2f3941)
	colPackD   = uint32(0x222a31)
	colSkin    = uint32(0xb98a72)
	colStrap   = uint32(0x1e252b)
)

func ik2(a, b V3, l1, l2 float32, bend V3) V3 {
	d := b.Sub(a)
	L := d.Len()
	if L < 1e-4 {
		return a
	}
	L = clamp(L, absf(l1-l2)+0.02, l1+l2-0.02)
	dir := d.Mul(1 / L)
	x := (l1*l1 - l2*l2 + L*L) / (2 * L)
	h2 := l1*l1 - x*x
	h := float32(0)
	if h2 > 0 {
		h = sqrtf(h2)
	}
	perp := bend.Sub(dir.Mul(bend.Dot(dir)))
	if perp.Len() < 1e-4 {
		perp = V(1, 0, 0)
	}
	perp = perp.Norm()
	return a.Add(dir.Mul(x)).Add(perp.Mul(h))
}

// parkSki lofts a twin-tip park ski along +X: 1.58 m, 104 mm underfoot, the
// same rockered profile at both ends so it rides switch, and a graphic top
// sheet with a coloured base, dark tip and tail blocks and an orange stripe.
func parkSki(s *Soup) {
	type station struct{ x, w, h, lift float32 }
	sts := []station{
		{-0.79, 0.017, 0.004, 0.086},
		{-0.73, 0.027, 0.005, 0.050},
		{-0.62, 0.037, 0.006, 0.019},
		{-0.42, 0.046, 0.008, 0.004},
		{-0.12, 0.052, 0.009, 0.000},
		{0.12, 0.052, 0.009, 0.000},
		{0.42, 0.046, 0.008, 0.004},
		{0.62, 0.037, 0.006, 0.019},
		{0.73, 0.027, 0.005, 0.050},
		{0.79, 0.017, 0.004, 0.086},
	}
	rings := make([][]V3, len(sts))
	for i, st := range sts {
		hw, hh := st.w, st.h
		// a rounded rectangular section: wide flat top and bottom, soft sides
		pts := [8][2]float32{
			{hw * 0.60, hh}, {hw, hh * 0.30}, {hw, -hh * 0.30}, {hw * 0.60, -hh},
			{-hw * 0.60, -hh}, {-hw, -hh * 0.30}, {-hw, hh * 0.30}, {-hw * 0.60, hh},
		}
		ring := make([]V3, 8)
		for k, p := range pts {
			ring[k] = V(st.x, st.lift+p[1], p[0])
		}
		rings[i] = ring
	}
	s.Loft(rings, true, colSki)
	// top sheet: light base, dark tip and tail blocks, orange stripe
	s.Box(V(-0.02, 0.0108, 0), V(0.30, 0.0016, 0.030), colSkiBase)
	s.Box(V(0.34, 0.0110, 0), V(0.12, 0.0016, 0.026), colSkiDark)
	s.Box(V(-0.38, 0.0110, 0), V(0.12, 0.0016, 0.026), colSkiDark)
	s.Box(V(0.06, 0.0116, 0), V(0.036, 0.0016, 0.031), colSkiTop)
	// steel edges along both sides and the base
	s.Box(V(0.00, 0.0100, 0.048), V(0.60, 0.0012, 0.0035), colEdge)
	s.Box(V(0.00, 0.0100, -0.048), V(0.60, 0.0012, 0.0035), colEdge)
	s.Box(V(0.00, -0.0085, 0), V(0.62, 0.0016, 0.040), colEdge)
	// binding plate and boot interface
	s.Box(V(0.00, 0.016, 0), V(0.11, 0.006, 0.034), colBoot)
	s.Box(V(0.05, 0.026, 0), V(0.05, 0.016, 0.030), colBootD)
}

// bootShell lofts a ski boot: sole, instep and a raised cuff.
func bootShell(s *Soup) {
	type station struct{ x, w, h, c float32 }
	sts := []station{
		{-0.11, 0.036, 0.030, 0.075},
		{-0.05, 0.046, 0.048, 0.078},
		{0.05, 0.048, 0.052, 0.080},
		{0.14, 0.044, 0.040, 0.072},
		{0.21, 0.034, 0.026, 0.062},
	}
	rings := make([][]V3, len(sts))
	for i, st := range sts {
		rings[i] = RingY(st.x, 0, 0, st.w, st.h, 10)
		for k := range rings[i] {
			rings[i][k] = V(st.x, st.c+rings[i][k].Y*0.0+st.h*0, rings[i][k].Z)
		}
		// rebuild as an ellipse in the YZ plane at this X
		ring := make([]V3, 10)
		for k := 0; k < 10; k++ {
			a := float32(k) / 10 * 6.2831853
			ring[k] = V(st.x, st.c+st.h*0.95*sinf(a), st.w*cosf(a))
		}
		rings[i] = ring
	}
	s.Loft(rings, true, colBoot)
	s.Box(V(0.0, 0.028, 0), V(0.19, 0.010, 0.052), colBootD)
	s.Box(V(0.10, 0.062, 0), V(0.02, 0.005, 0.038), colEdge)
	// cuff
	s.Tube(V(-0.04, 0.10, 0), V(-0.03, 0.20, 0), 0.052, 0.046, 10, colBoot)
}

// goggleBand lofts a strip around the front of the head.
func goggleBand(s *Soup, c V3, r, hy, a0, a1 float32, seg int, col uint32) {
	ring := func(y float32) []V3 {
		out := make([]V3, seg+1)
		for i := 0; i <= seg; i++ {
			a := a0 + (a1-a0)*float32(i)/float32(seg)
			out[i] = V(c.X+r*cosf(a), c.Y+y, c.Z+r*sinf(a))
		}
		return out
	}
	lo := ring(hy)
	hi := ring(-hy)
	for i := 0; i < seg; i++ {
		s.Quad(lo[i], lo[i+1], hi[i+1], hi[i], col)
	}
}

// BuildSkier fills s with the rider in local space:
// +X forward (ski tips), +Y up, +Z right, origin between the boots on the snow.
func BuildSkier(s *Soup, p SkierPose) {
	s.Reset()
	s.Flags = flagDouble
	c := clamp(p.Crouch, 0, 1)
	air := clamp(p.Air, 0, 1)
	lean := clamp(p.Lean, -1, 1)
	steer := clamp(p.Steer, -1, 1)
	grab := clamp(p.Grab, 0, 1)
	tuck := clamp(p.Tuck, 0, 1)

	// The turn animation is a weight shift, not a rotation of the whole body:
	// hips drop to the inside of the arc, shoulders stay square and counter
	// rotate, the outside arm lifts and the head looks through the turn.
	bank := clamp(p.Bank, -1, 1)
	roll := clamp(bank*0.55+steer*0.35, -1.3, 1.3)
	amt := clamp(absf(steer)*0.8+absf(bank)*0.7, 0, 1)
	hipZ := -steer*0.055 - bank*0.030
	shZ := steer*0.045 - bank*0.020
	breath := sinf(p.T*1.7) * 0.006

	// ---------------------------------------------------------------- skis
	for si := 0; si < 2; si++ {
		z := float32(0.118)
		if si == 1 {
			z = -0.118
		}
		rot := ARotZ(lean * 0.30).Mul(ARotY(steer * 0.045))
		base := ATrans(0.03, 0.02, z).Mul(rot)
		var ski Soup
		parkSki(&ski)
		s.Append(&ski, base, 1)
	}

	// -------------------------------------------------------------- skeleton
	hipY := 0.94 - 0.28*c - 0.10*tuck
	leanF := 0.06 + 0.30*c + 0.12*tuck - 0.22*air
	hipX := -0.02 + leanF*0.06
	shoulderY := hipY + 0.50 - 0.05*c + breath
	shoulderX := hipX + leanF*0.40

	for si := 0; si < 2; si++ {
		sgn := float32(1)
		z := float32(0.125)
		if si == 1 {
			sgn = -1
			z = -0.125
		}
		// ---- boot
		var boot Soup
		bootShell(&boot)
		s.Append(&boot, ATrans(-0.07, 0.0, z*0.92).Mul(ARotZ(lean*0.18)), 1)

		// ---- leg, ankle rolling with the edge and the hip sliding to the inside
		ankle := V(-0.02, 0.17, z*0.90+roll*0.018)
		hipP := V(hipX, hipY+breath, z*0.74+hipZ)
		knee := ik2(hipP, ankle, 0.45, 0.46, V(1, 0.05, sgn*0.12+roll*0.10))
		s.Tube(ankle, knee, 0.062, 0.082, 8, colPants)
		s.Tube(knee, hipP, 0.088, 0.100, 10, colPants)
		// knee pad
		s.SphereS(V(knee.X+0.035, knee.Y, knee.Z), 0.055, 0.075, 0.065, colPantsD)
		// ski strap over the boot cuff
		s.Box(V(-0.02, 0.19, z*0.92), V(0.05, 0.012, 0.058), colStrap)

		// ---- arm
		sh := V(shoulderX, shoulderY-0.02, sgn*0.185+shZ*0.3)
		grip := V(0.27, hipY+0.05, sgn*0.29)
		if air > 0.3 {
			grip = V(0.12, hipY+0.12, sgn*0.45)
		}
		if tuck > 0.2 {
			grip = V(0.36, hipY+0.03, sgn*0.12)
		}
		// outside arm reaches up and forward, inside arm tucks across
		if amt > 0.02 && tuck < 0.2 && air < 0.3 {
			if sgn*steer < 0 {
				grip = grip.Add(V(0.06*amt, 0.10*amt, sgn*0.04*amt))
			} else {
				grip = grip.Add(V(0.02*amt, -0.02*amt, -sgn*0.06*amt))
			}
		}
		if grab > 0.01 && si == 1 {
			grip = V(lerpf(grip.X, -0.44, grab), lerpf(grip.Y, 0.34, grab), lerpf(grip.Z, 0.14, grab))
		}
		elbow := ik2(sh, grip, 0.30, 0.28, V(-0.45, -0.5, sgn*1.0))
		s.Tube(sh, elbow, 0.064, 0.052, 8, colJacket)
		s.Tube(elbow, grip, 0.052, 0.042, 8, colJacketD)
		// shoulder cap
		s.SphereS(sh, 0.068, 0.064, 0.066, colJacket)
		// glove
		s.SphereS(grip, 0.062, 0.058, 0.055, colGlove)

		// ---- pole
		poleDir := V(-0.52, -0.66, sgn*0.22)
		if air > 0.3 || tuck > 0.2 {
			poleDir = V(-1.0, -0.10, sgn*0.28)
		}
		poleDir = poleDir.Norm()
		pend := grip.Add(poleDir.Mul(1.15))
		s.Tube(grip, pend, 0.010, 0.006, 6, colPole)
		s.SphereS(grip.Add(poleDir.Mul(0.06)), 0.026, 0.026, 0.026, colStrap)
		s.DiskY(pend, 0.048, 8, colPole)
	}

	// ---------------------------------------------------------------- torso
	torso := [][]V3{
		RingY(hipX+leanF*0.02, hipY-0.03, hipZ, 0.118, 0.150, 12),
		RingY(hipX+leanF*0.10, hipY+0.16, hipZ*0.75, 0.104, 0.146, 12),
		RingY(hipX+leanF*0.24, hipY+0.32, shZ*0.35, 0.112, 0.176, 12),
		RingY(hipX+leanF*0.36, hipY+0.46, shZ*0.75, 0.110, 0.196, 12),
		RingY(shoulderX, shoulderY, shZ, 0.096, 0.170, 12),
		RingY(shoulderX+0.01, shoulderY+0.07, shZ, 0.064, 0.090, 12),
	}
	s.Loft(torso, true, colJacket)
	// jacket hem and a centre zip
	s.Loft([][]V3{
		RingY(hipX+leanF*0.02, hipY-0.05, hipZ, 0.122, 0.154, 12),
		RingY(hipX+leanF*0.02, hipY+0.02, hipZ*0.9, 0.120, 0.152, 12),
	}, false, colJacketD)
	s.Box(V(hipX+leanF*0.22+0.02, hipY+0.22, 0), V(0.020, 0.20, 0.010), colJacketD)
	// collar
	s.Loft([][]V3{
		RingY(shoulderX+0.01, shoulderY+0.06, 0, 0.066, 0.092, 12),
		RingY(shoulderX+0.01, shoulderY+0.11, 0, 0.058, 0.082, 12),
	}, false, colJacketD)

	// ------------------------------------------------------------- backpack
	{
		var pack Soup
		pack.Loft([][]V3{
			RingY(0, -0.14, 0, 0.075, 0.115, 10),
			RingY(0, -0.02, 0, 0.085, 0.125, 10),
			RingY(0, 0.12, 0, 0.075, 0.105, 10),
		}, true, colPack)
		pack.Box(V(-0.02, 0.0, 0), V(0.030, 0.10, 0.070), colPackD)
		s.Append(&pack, ATrans(hipX-0.10+leanF*0.16, hipY+0.30, 0), 1)
		// straps over the shoulders
		for _, sgn := range []float32{1, -1} {
			s.Tube(V(shoulderX+0.02, shoulderY-0.01, sgn*0.075),
				V(hipX+leanF*0.14, hipY+0.10, sgn*0.125), 0.024, 0.020, 6, colStrap)
		}
	}

	// ----------------------------------------------------------------- head
	neck := V(shoulderX+0.01, shoulderY+0.08, shZ*0.9)
	head := V(shoulderX+0.045, shoulderY+0.19, shZ*1.3+steer*0.02)
	s.Tube(neck, head, 0.058, 0.055, 8, colSkin)
	// skull and jaw
	s.SphereS(V(head.X-0.005, head.Y, 0), 0.088, 0.098, 0.085, colSkin)
	s.SphereS(V(head.X+0.045, head.Y-0.035, 0), 0.055, 0.050, 0.060, colSkin)
	// helmet shell, brim and vents
	s.SphereS(V(head.X-0.005, head.Y+0.030, head.Z), 0.108, 0.100, 0.108, colHelmet)
	s.Box(V(head.X+0.098, head.Y+0.058, head.Z), V(0.045, 0.010, 0.098), colHelmetD)
	s.Box(V(head.X-0.02, head.Y+0.125, head.Z), V(0.052, 0.008, 0.030), colHelmetD)
	// goggles: dark band, lens and a highlight along the top
	goggleBand(s, V(head.X+0.002, head.Y, head.Z), 0.098, 0.030, -1.15, 1.15, 10, colGoggle)
	goggleBand(s, V(head.X+0.002, head.Y, head.Z), 0.104, 0.020, -0.95, 0.95, 10, colLens)
	goggleBand(s, V(head.X+0.002, head.Y, head.Z), 0.107, 0.006, -0.85, 0.85, 8, colLensHi)
	// strap around the back of the helmet
	goggleBand(s, V(head.X+0.002, head.Y, head.Z), 0.100, 0.022, 2.0, 4.28, 8, colStrap)
}
