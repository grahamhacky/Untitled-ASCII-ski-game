package game

type SkierPose struct {
	Crouch float32
	Lean   float32
	Steer  float32
	Air    float32
	Grab   float32
	Tuck   float32
	Speed  float32
	Crash  float32
	Pole   float32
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

// skiBoard lofts a shaped board along +X with rocker at both ends.
func skiBoard(s *Soup) {
	type station struct{ x, w, h, lift float32 }
	// a 1.7 m freeride board: rockered tip and tail, 90 mm underfoot
	sts := []station{
		{-0.86, 0.024, 0.004, 0.038},
		{-0.78, 0.031, 0.005, 0.016},
		{-0.62, 0.039, 0.007, 0.002},
		{-0.34, 0.044, 0.009, 0.000},
		{0.00, 0.046, 0.009, 0.000},
		{0.32, 0.046, 0.009, 0.000},
		{0.56, 0.044, 0.008, 0.003},
		{0.72, 0.040, 0.007, 0.018},
		{0.82, 0.034, 0.006, 0.042},
		{0.87, 0.026, 0.005, 0.070},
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
	// top sheet stripe and steel edges over the flat middle of the board
	s.Box(V(-0.04, 0.0105, 0), V(0.52, 0.0018, 0.024), colSkiTop)
	s.Box(V(0.00, 0.0100, 0.042), V(0.62, 0.0012, 0.004), colEdge)
	s.Box(V(0.00, 0.0100, -0.042), V(0.62, 0.0012, 0.004), colEdge)
	s.Box(V(0.00, -0.0085, 0), V(0.70, 0.0016, 0.034), colEdge)
	// binding plate and boot interface
	s.Box(V(0.00, 0.016, 0), V(0.10, 0.006, 0.032), colBoot)
	s.Box(V(0.06, 0.026, 0), V(0.05, 0.016, 0.028), colBootD)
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

	// ---------------------------------------------------------------- skis
	for si := 0; si < 2; si++ {
		z := float32(0.118)
		if si == 1 {
			z = -0.118
		}
		rot := ARotZ(lean * 0.30).Mul(ARotY(steer * 0.045))
		base := ATrans(0.03, 0.02, z).Mul(rot)
		var ski Soup
		skiBoard(&ski)
		s.Append(&ski, base, 1)
	}

	// -------------------------------------------------------------- skeleton
	hipY := 0.94 - 0.28*c - 0.10*tuck
	leanF := 0.06 + 0.30*c + 0.12*tuck - 0.22*air
	hipX := -0.02 + leanF*0.06
	shoulderY := hipY + 0.50 - 0.05*c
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

		// ---- leg
		ankle := V(-0.02, 0.17, z*0.90)
		hipP := V(hipX, hipY, z*0.74)
		knee := ik2(hipP, ankle, 0.45, 0.46, V(1, 0.05, sgn*0.12))
		s.Tube(ankle, knee, 0.062, 0.082, 8, colPants)
		s.Tube(knee, hipP, 0.088, 0.100, 10, colPants)
		// knee pad
		s.SphereS(V(knee.X+0.035, knee.Y, knee.Z), 0.055, 0.075, 0.065, colPantsD)
		// ski strap over the boot cuff
		s.Box(V(-0.02, 0.19, z*0.92), V(0.05, 0.012, 0.058), colStrap)

		// ---- arm
		sh := V(shoulderX, shoulderY-0.02, sgn*0.185)
		grip := V(0.24, hipY+0.02, sgn*0.33)
		if air > 0.3 {
			grip = V(0.12, hipY+0.12, sgn*0.45)
		}
		if tuck > 0.2 {
			grip = V(0.36, hipY+0.03, sgn*0.12)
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
		RingY(hipX+leanF*0.02, hipY-0.03, 0, 0.118, 0.150, 12),
		RingY(hipX+leanF*0.10, hipY+0.16, 0, 0.104, 0.146, 12),
		RingY(hipX+leanF*0.24, hipY+0.32, 0, 0.112, 0.176, 12),
		RingY(hipX+leanF*0.36, hipY+0.46, 0, 0.110, 0.196, 12),
		RingY(shoulderX, shoulderY, 0, 0.096, 0.170, 12),
		RingY(shoulderX+0.01, shoulderY+0.07, 0, 0.064, 0.090, 12),
	}
	s.Loft(torso, true, colJacket)
	// jacket hem and a centre zip
	s.Loft([][]V3{
		RingY(hipX+leanF*0.02, hipY-0.05, 0, 0.122, 0.154, 12),
		RingY(hipX+leanF*0.02, hipY+0.02, 0, 0.120, 0.152, 12),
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
	neck := V(shoulderX+0.01, shoulderY+0.08, 0)
	head := V(shoulderX+0.045, shoulderY+0.19, 0)
	s.Tube(neck, head, 0.058, 0.055, 8, colSkin)
	// skull and jaw
	s.SphereS(V(head.X-0.005, head.Y, 0), 0.088, 0.098, 0.085, colSkin)
	s.SphereS(V(head.X+0.045, head.Y-0.035, 0), 0.055, 0.050, 0.060, colSkin)
	// helmet shell, brim and vents
	s.SphereS(V(head.X-0.005, head.Y+0.030, 0), 0.108, 0.100, 0.108, colHelmet)
	s.Box(V(head.X+0.098, head.Y+0.058, 0), V(0.045, 0.010, 0.098), colHelmetD)
	s.Box(V(head.X-0.02, head.Y+0.125, 0), V(0.052, 0.008, 0.030), colHelmetD)
	// goggles: dark band, lens and a highlight along the top
	goggleBand(s, V(head.X+0.002, head.Y, 0), 0.098, 0.030, -1.15, 1.15, 10, colGoggle)
	goggleBand(s, V(head.X+0.002, head.Y, 0), 0.104, 0.020, -0.95, 0.95, 10, colLens)
	goggleBand(s, V(head.X+0.002, head.Y, 0), 0.107, 0.006, -0.85, 0.85, 8, colLensHi)
	// strap around the back of the helmet
	goggleBand(s, V(head.X+0.002, head.Y, 0), 0.100, 0.022, 2.0, 4.28, 8, colStrap)
}
