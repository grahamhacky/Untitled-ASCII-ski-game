package game

import (
	"math"
	"runtime"
	"sync"
)

const sunRadius = 200

func (r *Raster) AddSoup(s *Soup, t Aff, flags uint8, tint float32) {
	n := len(s.P)
	for i := 0; i+2 < n; i += 3 {
		c := s.C[i]
		if tint != 1 {
			cr, cg, cb := toRGB(c)
			c = fromRGB(cr*tint, cg*tint, cb*tint)
		}
		r.Tris = append(r.Tris, Tri{
			P:     [3]V3{t.Pt(s.P[i]), t.Pt(s.P[i+1]), t.Pt(s.P[i+2])},
			C:     c,
			A:     255,
			Flags: flags | s.Flags,
		})
	}
}

// addGlow adds a warm sun bloom to a packed sky colour.
func addGlow(c uint32, k float32) uint32 {
	if k <= 0.003 {
		return c
	}
	return packRGB(float32(c>>16&0xff)+k*52, float32(c>>8&0xff)+k*44, float32(c&0xff)+k*30)
}

func (g *Game) drawSky(cam Camera) {
	f := g.Scn
	// sun-side sky glow: one horizontal falloff table reused on every row
	sx := float32(-1e6)
	sp := cam.Pos.Add(SunDir.Mul(900))
	sv := cam.View(sp)
	if sv.Z > 1 {
		sx, _ = cam.ProjectS(sv)
	}
	for i := 0; i < f.W && i < len(g.skyX); i++ {
		dx := (float32(i) - sx) / 340
		g.skyX[i] = float32(math.Exp(float64(-dx * dx)))
	}
	for y := 0; y < f.H; y++ {
		vy := (cam.CY - float32(y)) / cam.Focal
		elev := cam.Pitch + float32(math.Atan(float64(vy)))
		var c uint32
		if elev >= 0 {
			// three stops, joined with smoothsteps so the gradient has no crease:
			// fog colour at the horizon, clear sky blue overhead
			t1 := clamp(elev/0.26, 0, 1)
			t1 = t1 * t1 * (3 - 2*t1)
			c = mixCol(FogColor, 0x7497b6, t1)
			t2 := clamp((elev-0.14)/0.66, 0, 1)
			c = mixCol(c, 0x244f79, t2*t2*(3-2*t2))
		} else {
			t := clamp(-elev/0.55, 0, 1)
			c = mixCol(FogColor, 0xbcc9d5, t)
		}
		// no separate haze wash: the gradient starts at exactly the fog colour,
		// so the snowfield melts into the sky instead of meeting a pale band
		vf := 1 - clamp(elev/0.80, 0, 1)
		vf = vf * vf * vf
		row := f.Pix[y*f.W : (y+1)*f.W]
		if vf > 0.004 && len(g.skyX) >= f.W {
			k := vf * 0.24
			for i := range row {
				row[i] = addGlow(c, g.skyX[i]*k)
			}
		} else {
			for i := range row {
				row[i] = c
			}
		}
	}

	sp = cam.Pos.Add(SunDir.Mul(900))
	sv = cam.View(sp)
	if sv.Z > 1 {
		spx, spy := cam.ProjectS(sv)
		ix := int(spx + 0.5)
		iy := int(spy + 0.5)
		R := sunRadius
		for y := maxi(iy-R, 0); y < mini(iy+R+1, f.H); y++ {
			lrow := (y - iy + R) * (2*R + 1)
			for x := maxi(ix-R, 0); x < mini(ix+R+1, f.W); x++ {
				glow := g.sunLUT[lrow+(x-ix+R)]
				if glow <= 0.002 {
					continue
				}
				i := y*f.W + x
				cr, cg, cb := toRGB(f.Pix[i])
				f.Pix[i] = fromRGB(cr+glow*1.00, cg+glow*0.94, cb+glow*0.80)
			}
		}
	}
}

func (g *Game) addMountains(cam Camera) {
	t := ATrans(cam.Pos.X, cam.Pos.Y, cam.Pos.Z)
	g.R.AddSoup(g.Mount, t, flagUnlit|flagNoFog|flagDouble, 1)
}

// terrain grid offsets: geometric growth from under the lens to the horizon, so
// there is no abrupt change in sampling density to show up as a shading seam.
func terrainOffsets() ([]float32, []float32) {
	xs := []float32{-34}
	o, step := float32(1.1), float32(1.45)
	for o < 460 {
		xs = append(xs, o)
		o += step
		step *= 1.085
	}
	half := []float32{0}
	z, zstep := float32(1.1), float32(1.5)
	for z < 240 {
		half = append(half, z)
		z += zstep
		zstep *= 1.105
	}
	zs := make([]float32, 0, len(half)*2-1)
	for i := len(half) - 1; i >= 1; i-- {
		zs = append(zs, -half[i])
	}
	zs = append(zs, half...)
	return xs, zs
}

// scaleCol multiplies a packed colour by k.
func scaleCol(c uint32, k float32) uint32 {
	r, g, b := toRGB(c)
	return fromRGB(r*k, g*k, b*k)
}

// snowDetail adds the surface texture you read speed against: corduroy on the
// piste, wind crust and old tracks off it.
func snowDetail(c uint32, x, z float32) uint32 {
	r, g, b := toRGB(c)
	az := absf(z)
	// groomer bands only exist inside the machine-worked corridor
	k := 1 - sstep(12, 16, az)
	if k > 0.01 {
		s := 0.5 + 0.5*sinf(z*0.95)
		m := 1 + (s-0.5)*0.075*k
		r, g, b = r*m, g*m, b*m
	}
	// wind crust: broad dappling plus sastrugi streaks across the fall line
	cr := fbm2(x*0.09, z*0.13)*0.075 + fbm2(x*0.032+3.7, z*0.22)*0.055
	m := 1 + cr
	warm := 1 + 0.018*sinf(x*0.021)
	return fromRGB(r*m*warm, g*m*warm, b*m*(warm+0.006))
}

func terrainColor(n V3, x, z float32) uint32 {
	snow := uint32(0xeaf1f7)
	if absf(z) < 27 {
		snow = uint32(0xf7fbfd)
	}
	v := hashF(int32(x*0.6), int32(z*0.6))
	cr, cg, cb := toRGB(snow)
	cr += (v - 0.5) * 0.035
	cg += (v - 0.5) * 0.030
	cb += (v - 0.5) * 0.020
	snow = fromRGB(cr, cg, cb)
	rock := uint32(0x4f5761)
	rock2 := uint32(0x6b7480)
	t := sstep(0.58, 0.78, n.Y)
	if t >= 0.999 {
		return snow
	}
	rv := hashF(int32(x*0.35)+17, int32(z*0.35))
	rk := mixCol(rock, rock2, rv)
	return mixCol(rk, snow, t)
}

// tvert is a terrain vertex: smooth normal plus its shaded albedo.
type tvert struct {
	n V3
	c uint32
}

func (g *Game) addTerrain(cam Camera) {
	w := g.W
	xs, zs := terrainOffsets()
	ni, nz := len(xs), len(zs)
	total := ni * nz
	if cap(g.th) < total {
		g.th = make([]float32, total)
	}
	if cap(g.vnb) < total {
		g.vnb = make([]tvert, total)
	}
	hs := g.th[:total]
	tv := g.vnb[:total]
	px := g.Sk.Pos.X
	for i, xo := range xs {
		x := px + xo
		row := hs[i*nz : (i+1)*nz]
		for j, z := range zs {
			row[j] = w.H(x, z)
		}
	}
	// one coarse copy of the heightfield serves every shadow and sky test below
	g.buildShadowGrid(px, xs, zs, hs, nz)

	// per-vertex normals give the snow a continuous surface instead of facets,
	// and the sun and sky tests give it the shading a real slope has: ridges
	// throwing long shadows across the fall line, hollows sitting colder than
	// the wind-scoured crests.
	for i := 0; i < ni; i++ {
		i0, i1 := maxi(i-1, 0), mini(i+1, ni-1)
		dx := maxf(xs[i1]-xs[i0], 0.05)
		x := px + xs[i]
		for j := 0; j < nz; j++ {
			j0, j1 := maxi(j-1, 0), mini(j+1, nz-1)
			dz := maxf(zs[j1]-zs[j0], 0.05)
			z := zs[j]
			h := hs[i*nz+j]
			gx := (hs[i1*nz+j] - hs[i0*nz+j]) / dx
			gz := (hs[i*nz+j1] - hs[i*nz+j0]) / dz
			n := V(-gx, 1, -gz).Norm()
			// wind relief: the mesh cannot resolve a drift smaller than a cell,
			// so the shading carries it as a tilt of the surface normal. Faded
			// out where a cell is several metres wide and it would just alias.
			dcam := V(x-cam.Pos.X, h-cam.Pos.Y, z-cam.Pos.Z)
			dist := dcam.Len()
			if k := 1 - sstep(16, 52, dist); k > 0.01 {
				rn := V(fbm2(x*0.115+3.1, z*0.115), 0, fbm2(x*0.115, z*0.115+9.4)).Mul(k * 0.30)
				n = V(n.X+rn.X, n.Y, n.Z+rn.Z).Norm()
			}
			avg := 0.25 * (hs[i1*nz+j] + hs[i0*nz+j] + hs[i*nz+j1] + hs[i*nz+j0])
			// hollows sit in their own shade, wind-packed ridges catch the sky
			ao := clamp(1+(h-avg)*0.34, 0.70, 1.0) * g.skyVis(x, h, z)
			sv := g.sunVis(x, h, z)
			// the shadow grid is fixed in world space, so a cell covers more pixels
			// the further away it is. Ease the shadow out with distance before that
			// coarseness reads as a smear across the snowfield.
			if dist > 45 {
				sv = 1 - (1-sv)*(1-0.78*sstep(45, 115, dist))
			}
			vdir := dcam.Mul(1 / maxf(dist, 1e-4))
			alb := snowDetail(terrainColor(n, x, z), x, z)
			cr, cg, cb := litRGBVis(alb, n, vdir, ao, sv)
			tv[i*nz+j] = tvert{n: n, c: fromRGB(cr, cg, cb)}
		}
	}
	for i := 0; i+1 < ni; i++ {
		x0 := px + xs[i]
		x1 := px + xs[i+1]
		for j := 0; j+1 < nz; j++ {
			z0 := zs[j]
			z1 := zs[j+1]
			p00 := V(x0, hs[i*nz+j], z0)
			p10 := V(x1, hs[(i+1)*nz+j], z0)
			p11 := V(x1, hs[(i+1)*nz+j+1], z1)
			p01 := V(x0, hs[i*nz+j+1], z1)
			n1 := p10.Sub(p00).Cross(p11.Sub(p00)).Norm()
			if n1.Y < 0 {
				n1 = n1.Mul(-1)
			}
			n2 := p00.Sub(p01).Cross(p11.Sub(p01)).Norm()
			if n2.Y < 0 {
				n2 = n2.Mul(-1)
			}
			a := tv[i*nz+j]
			b := tv[(i+1)*nz+j]
			c := tv[(i+1)*nz+j+1]
			d := tv[i*nz+j+1]
			g.R.Tris = append(g.R.Tris,
				Tri{P: [3]V3{p00, p10, p11}, C: a.c, CV: [3]uint32{a.c, b.c, c.c}, VN: [3]V3{a.n, b.n, c.n}, HasV: true, A: 255, N: n1, HasN: true, Flags: flagUnlit},
				Tri{P: [3]V3{p00, p11, p01}, C: a.c, CV: [3]uint32{a.c, c.c, d.c}, VN: [3]V3{a.n, c.n, d.n}, HasV: true, A: 255, N: n2, HasN: true, Flags: flagUnlit},
			)
		}
	}
}

func (g *Game) addProps(cam Camera) {
	w := g.W
	px := g.Sk.Pos.X
	lo := int(px)/propBucket - 9
	hi := int(px)/propBucket + 9
	for b := lo; b <= hi; b++ {
		if b < 0 || b >= len(w.propc) {
			continue
		}
		for _, packed := range w.propc[b] {
			kind := packed >> 24
			idx := packed & 0xffffff
			var p *Prop
			var soup *Soup
			if kind == 0 {
				p = w.TreeAt(idx)
				soup = g.Tree
			} else {
				p = w.RockAt(idx)
				soup = g.Rock
			}
			dx := p.X - cam.Pos.X
			dz := p.Z - cam.Pos.Z
			if dx*dx+dz*dz > 205*205 {
				continue
			}
			if dx*cam.Fwd.X+dz*cam.Fwd.Z < -26 {
				continue
			}
			dist := float32(math.Sqrt(float64(dx*dx + dz*dz)))
			if kind == 0 && dist > 85 {
				soup = g.TreeLod
			}
			t := ATrans(p.X, p.Y-0.05, p.Z).Mul(ARotY(p.Rot)).Mul(AScale(p.Scale))
			if kind == 1 {
				t = ATrans(p.X, p.Y-0.15, p.Z).Mul(ARotY(p.Rot)).Mul(AScale(p.Scale))
			}
			tint := float32(0.92) + 0.16*hashF(int32(p.X), int32(p.Z))
			g.R.AddSoup(soup, t, 0, tint)
		}
	}

	// piste marker flags give the eye something to measure speed against
	start := float32(int(px/45)*45) - 90
	for mx := start; mx < px+260; mx += 45 {
		if mx < 10 {
			continue
		}
		for _, z := range []float32{-13.5, 13.5} {
			g.R.AddSoup(g.Flag, ATrans(mx, w.H(mx, z), z).Mul(AScale(0.8)), 0, 1)
		}
	}

	if absf(w.FinishX()-px) < 420 && g.State != StateFinish {
		fx := w.FinishX()
		g.R.AddSoup(g.Arch, ATrans(fx, w.H(fx, 0)-0.1, 0), 0, 1)
	}
}

type TrailPt struct {
	P V3
	H float32
	T float32
}

func (g *Game) updateTrail(dt float32) {
	sk := &g.Sk
	if sk.Air || sk.CrashT > 0 || sk.Rail >= 0 {
		return
	}
	g.TrailT += dt
	if g.TrailT < 0.085 {
		return
	}
	g.TrailT = 0
	g.Trail = append(g.Trail, TrailPt{P: sk.Pos, H: sk.Heading, T: g.T})
	if len(g.Trail) > 110 {
		g.Trail = g.Trail[1:]
	}
}

func (g *Game) addTrail() {
	tr := g.Trail
	if len(tr) < 2 {
		return
	}
	for i := 1; i < len(tr); i++ {
		a, b := tr[i-1], tr[i]
		if a.T-b.T > 0.5 {
			continue
		}
		age := g.T - b.T
		if age > 7 {
			continue
		}
		alpha := uint8(clamp(1-age/7, 0, 1) * 62)
		if alpha < 4 {
			continue
		}
		fa := V(cosf(a.H), 0, sinf(a.H))
		fb := V(cosf(b.H), 0, sinf(b.H))
		ra := fa.Cross(V(0, 1, 0))
		rb := fb.Cross(V(0, 1, 0))
		a0 := V(a.P.X, 0, a.P.Z)
		b0 := V(b.P.X, 0, b.P.Z)
		for _, side := range []float32{-1, 1} {
			pa := a0.Add(ra.Mul(0.115 * side))
			pb := b0.Add(rb.Mul(0.115 * side))
			pa.Y = g.W.H(pa.X, pa.Z) + 0.035
			pb.Y = g.W.H(pb.X, pb.Z) + 0.035
			p0 := pa.Sub(ra.Mul(0.045))
			p1 := pa.Add(ra.Mul(0.045))
			p2 := pb.Add(rb.Mul(0.045))
			p3 := pb.Sub(rb.Mul(0.045))
			g.R.Tris = append(g.R.Tris,
				Tri{P: [3]V3{p0, p1, p2}, C: 0x1c2f3b, A: alpha, Flags: flagUnlit | flagDouble},
				Tri{P: [3]V3{p0, p2, p3}, C: 0x1c2f3b, A: alpha, Flags: flagUnlit | flagDouble},
			)
		}
	}
}

// shadowBlob lays a soft two-ring shadow on the snow along the sun direction.
func (g *Game) shadowBlob(cx, cz, across, along float32, dark uint8) {
	sh := V(-SunDir.X, 0, -SunDir.Z).Norm()
	bx := cx + sh.X*along*0.55
	bz := cz + sh.Z*along*0.55
	ac := V(-sh.Z, 0, sh.X)
	core := V(bx, g.W.H(bx, bz)+0.045, bz)
	for ring := 0; ring < 3; ring++ {
		f := 1 + float32(ring)*0.55
		a := uint8(float32(dark) * (1 - float32(ring)*0.42))
		seg := 10
		var prev V3
		havePrev := false
		for i := 0; i <= seg; i++ {
			ang := float32(i) / float32(seg) * 6.2831853
			px := bx + ac.X*across*f*cosf(ang) + sh.X*along*f*sinf(ang)
			pz := bz + ac.Z*across*f*cosf(ang) + sh.Z*along*f*sinf(ang)
			p := V(px, g.W.H(px, pz)+0.045, pz)
			if havePrev {
				g.R.Tris = append(g.R.Tris, Tri{P: [3]V3{core, prev, p}, C: 0x16232d, A: a, Flags: flagUnlit | flagDouble})
			}
			prev = p
			havePrev = true
		}
	}
}

func (g *Game) addShadow() {
	sk := &g.Sk
	across := float32(0.52)
	along := float32(2.0)
	if sk.Air {
		across = maxf(0.18, 0.52-sk.AirT*0.07)
		along = maxf(0.9, 2.0-sk.AirT*0.35)
	}
	g.shadowBlob(sk.Pos.X, sk.Pos.Z, across, along, 122)
}

func (g *Game) skierTransform() Aff {
	sk := &g.Sk
	n := g.W.Normal(sk.Pos.X, sk.Pos.Z)
	fwd := V(cosf(sk.Heading), 0, sinf(sk.Heading))
	fwd = fwd.Sub(n.Mul(fwd.Dot(n)))
	if fwd.Len() < 0.05 {
		fwd = V(1, 0, 0)
	}
	fwd = fwd.Norm()
	right := fwd.Cross(n).Norm()
	var root Aff
	root.R = [9]float32{
		fwd.X, n.X, right.X,
		fwd.Y, n.Y, right.Y,
		fwd.Z, n.Z, right.Z,
	}
	root.T = V(sk.Pos.X, sk.Pos.Y+0.02, sk.Pos.Z)
	if sk.CrashT > 0 {
		root = root.Mul(ARotAxis(V(0.4, 1, 0.2), sk.Tumble)).Mul(ATrans(0, 0.55, 0))
		return root
	}
	root = root.Mul(ARotY(sk.Spin * 0.0174533)).Mul(ARotZ(sk.Flip * 0.0174533))
	// roll onto the edge: the whole body banks into the carve
	root = root.Mul(ARotX(-clamp(sk.Bank, -1.15, 1.15) * 0.55))
	return root
}

func (g *Game) addSkier() {
	sk := &g.Sk
	pose := SkierPose{
		Crouch: sk.Crouch,
		Lean:   sk.Lean,
		Steer:  sk.Steer,
		Bank:   sk.Bank,
		Air:    sk.Air01,
		Grab:   clamp(sk.GrabHold/0.45, 0, 1),
		Tuck:   sk.Tuck,
		Speed:  sk.Vel.Len(),
		T:      g.T,
	}
	BuildSkier(g.SkMdl, pose)
	g.R.AddSoup(g.SkMdl, g.skierTransform(), 0, 1)
}

func (g *Game) Draw() {
	g.R.Reset()
	cam := g.camera()
	g.drawSky(cam)
	g.addMountains(cam)
	g.addTerrain(cam)
	g.addProps(cam)
	g.addRails(cam)
	g.addTrail()
	g.addShadow()
	g.addSkier()
	g.addParticles(cam)
	g.R.Render(g.Scn, cam)
	g.bloom(g.Scn)
	g.post()
	Blit(g.UI, g.Scn)
	if !g.NoHUD {
		g.drawHUD()
	}
	g.blitPixels()
}

func (g *Game) blitPixels() {
	p := g.Pix
	src := g.UI.Pix
	n := runtime.NumCPU()
	if n > 2 {
		n = 2
	}
	rows := (g.UI.H + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > g.UI.H {
			y1 = g.UI.H
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				o := y * g.UI.W * 4
				expandRGB(p[o:o+g.UI.W*4], g.UI.W, src[y*g.UI.W:(y+1)*g.UI.W])
			}
		}(y0, y1)
	}
	wg.Wait()
}

func maxi(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func mini(a, b int) int {
	if a < b {
		return a
	}
	return b
}
