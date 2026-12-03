package game

func buildTree() *Soup {
	s := &Soup{Flags: flagDouble}
	s.Cylinder(V(0, 0, 0), 0.15, 1.35, 5, 0x3b2c22)
	s.Cone(V(0, 0.95, 0), 1.62, 2.55, 7, 0x24473a)
	s.Cone(V(0, 2.45, 0), 1.28, 2.30, 7, 0x2a5041)
	s.Cone(V(0, 3.80, 0), 0.88, 2.05, 6, 0x305c49)
	// snow load caught on the branch tiers
	s.Cone(V(0, 1.55, 0), 1.05, 0.80, 7, 0xe4edf3)
	s.Cone(V(0, 2.95, 0), 0.80, 0.72, 7, 0xe8f0f5)
	s.Cone(V(0, 4.25, 0), 0.54, 0.62, 6, 0xedf3f7)
	return s
}

// buildTreeLod is the distant tree: one canopy, a third of the triangles.
func buildTreeLod() *Soup {
	s := &Soup{Flags: flagDouble}
	s.Cylinder(V(0, 0, 0), 0.15, 1.35, 4, 0x3b2c22)
	s.Cone(V(0, 1.0, 0), 1.55, 4.9, 5, 0x21402f)
	return s
}

func buildRock() *Soup {
	s := &Soup{Flags: flagDouble}
	s.Sphere(V(0, 0.55, 0), 0.95, 0x565e66)
	s.Sphere(V(0.55, 0.30, 0.35), 0.55, 0x4a525a)
	s.Sphere(V(-0.45, 0.26, -0.20), 0.45, 0x646c74)
	return s
}

// buildFlag is a slalom gate: pole plus a square flag at the top.
func buildFlag() *Soup {
	s := &Soup{Flags: flagDouble}
	s.Cylinder(V(0, 0, 0), 0.055, 2.25, 5, 0xcfd8de)
	s.Quad(V(0, 2.25, 0), V(0, 1.75, 0), V(0.85, 1.95, 0), V(0.85, 2.25, 0), 0xe0562c)
	s.Quad(V(0, 2.25, 0), V(0.85, 2.25, 0), V(0.85, 1.95, 0), V(0, 1.75, 0), 0xc44a24)
	return s
}

// buildArch is the finish gate, 26 m wide.
func buildArch() *Soup {
	s := &Soup{Flags: flagDouble}
	for _, z := range []float32{-13, 13} {
		s.Box(V(0, 2.9, z), V(0.30, 2.9, 0.30), 0x2a3138)
		s.Box(V(0, 0.25, z), V(0.65, 0.25, 0.65), 0x1d2329)
	}
	s.Box(V(0, 6.05, 0), V(0.32, 0.30, 13.4), 0x2a3138)
	s.Box(V(0, 6.45, 0), V(0.18, 0.14, 13.4), 0xe0562c)
	// banner face
	s.Box(V(0, 5.55, 0), V(0.10, 0.52, 11.0), 0xe8eef2)
	s.Box(V(0, 5.55, 0), V(0.13, 0.11, 11.0), 0xe0562c)
	return s
}

// buildMountains creates two distant rings of peaks in camera-local space.
func buildMountains(seed int64) *Soup {
	s := &Soup{Flags: flagDouble | flagUnlit | flagNoFog}
	type layer struct {
		rad   float32
		base  float32
		hi    float32
		col   uint32
		seg   int
		rough float32
	}
	layers := []layer{
		{1500, -520, 400, 0x8aa5b9, 40, 0.9},
		{2300, -640, 600, 0x9fb8ca, 44, 1.3},
		{3200, -800, 740, 0xb2c8d7, 48, 1.8},
	}
	for _, L := range layers {
		top := make([]V3, L.seg)
		for i := 0; i < L.seg; i++ {
			ang := float32(i) / float32(L.seg) * 6.2831853
			n := vnoise(float32(i)*0.55, L.rough*7.3)
			n2 := vnoise(float32(i)*1.7+9, L.rough*3.1)
			h := L.base + L.hi*(0.28+0.72*n*n) + 90*n2
			r := L.rad * (0.92 + 0.16*vnoise(float32(i)*0.9, 3.3))
			top[i] = V(r*cosf(ang), h, r*sinf(ang))
		}
		for i := 0; i < L.seg; i++ {
			j := (i + 1) % L.seg
			b0 := V(top[i].X, L.base, top[i].Z)
			b1 := V(top[j].X, L.base, top[j].Z)
			for k := 0; k < 2; k++ {
				var p0, p1, p2 V3
				if k == 0 {
					p0, p1, p2 = b0, b1, top[j]
				} else {
					p0, p1, p2 = b0, top[j], top[i]
				}
				n := p1.Sub(p0).Cross(p2.Sub(p0)).Norm()
				lit := maxf(0, n.Dot(SunDir))
				c := mixCol(L.col, 0xffffff, lit*0.22)
				c = mixCol(c, 0x54708a, (1-lit)*0.24)
				// distance haze baked in: far ridges are lower contrast
				c = mixCol(c, FogColor, 0.15+0.13*float32(L.rad)/3200)
				s.Tri(p0, p1, p2, c)
			}
		}
	}
	return s
}
