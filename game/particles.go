package game

import "math/rand"

type Particle struct {
	Pos  V3
	Vel  V3
	Life float32
	Max  float32
	Size float32
	Col  uint32 // 0 = snow white
}

var partRng = rand.New(rand.NewSource(99))

// spark throws a small hot chip off the rail.
func (g *Game) spark(p V3, dx, dz, spd float32) {
	life := float32(0.14 + float32(partRng.Float64())*0.22)
	g.Parts = append(g.Parts, Particle{
		Pos:  p.Add(V(-dx*0.3, 0.02, -dz*0.3)),
		Vel:  V(-dx*spd*0.25+float32(partRng.Float64())*2-1, 0.6+float32(partRng.Float64())*2.2, -dz*spd*0.25+float32(partRng.Float64())*2-1),
		Life: life,
		Max:  life,
		Size: float32(0.020 + float32(partRng.Float64())*0.028),
		Col:  0xffd7a2,
	})
}

func (g *Game) burst(p V3, n int) {
	for i := 0; i < n; i++ {
		life := float32(0.35 + float32(partRng.Float64())*0.6)
		g.Parts = append(g.Parts, Particle{
			Pos:  p.Add(V(float32(partRng.Float64())*0.8-0.4, 0.15, float32(partRng.Float64())*0.8-0.4)),
			Vel:  V(float32(partRng.Float64())*4-2, 1.2+float32(partRng.Float64())*3.4, float32(partRng.Float64())*4-2),
			Life: life,
			Max:  life,
			Size: float32(0.055 + float32(partRng.Float64())*0.10),
		})
	}
}

func (g *Game) updateParticles(dt float32) {
	sk := &g.Sk
	if !sk.Air && sk.CrashT == 0 && sk.Skid > 0.35 && sk.Vel.Len() > 6 {
		g.Spray += dt * 90 * sk.Skid
		for g.Spray >= 1 {
			g.Spray--
			side := float32(1)
			if float32(partRng.Float64()) < 0.5 {
				side = -1
			}
			base := sk.Pos.Add(V(-0.5, 0.06, side*0.24))
			life := float32(0.3 + float32(partRng.Float64())*0.45)
			g.Parts = append(g.Parts, Particle{
				Pos:  base,
				Vel:  V(-sk.Vel.X*0.10+float32(partRng.Float64())*1.4, 1.0+float32(partRng.Float64())*2.0, side*(1.2+float32(partRng.Float64())*2.2)),
				Life: life,
				Max:  life,
				Size: float32(0.045 + float32(partRng.Float64())*0.085),
			})
		}
	}
	out := g.Parts[:0]
	for _, p := range g.Parts {
		p.Life -= dt
		if p.Life <= 0 {
			continue
		}
		p.Vel.Y -= 7.5 * dt
		p.Vel = p.Vel.Mul(1 - 1.8*dt)
		p.Pos = p.Pos.Add(p.Vel.Mul(dt))
		gh := g.W.H(p.Pos.X, p.Pos.Z)
		if p.Pos.Y < gh {
			p.Pos.Y = gh
			p.Vel = V(p.Vel.X*0.5, 0, p.Vel.Z*0.5)
		}
		out = append(out, p)
	}
	g.Parts = out
	if len(g.Parts) > 900 {
		g.Parts = g.Parts[len(g.Parts)-900:]
	}
}

func (g *Game) addParticles(cam Camera) {
	for _, p := range g.Parts {
		life := p.Life / p.Max
		a := uint8(clamp(life, 0, 1) * 105)
		if a < 6 {
			continue
		}
		// a billboard right in front of the lens would read as a hard white
		// square, so fade the near ones out
		dist := p.Pos.Sub(cam.Pos).Len()
		if dist < 1.0 {
			continue
		}
		a = uint8(float32(a) * clamp((dist-1.0)/1.6, 0, 1))
		if a < 4 {
			continue
		}
		s := p.Size * (0.6 + 0.7*(1-life))
		// an octagonal billboard reads as a soft puff; a quad reads as a square
		const seg = 8
		col := p.Col
		if col == 0 {
			col = 0xeef5fa
		}
		var prev V3
		have := false
		for i := 0; i <= seg; i++ {
			ang := float32(i) / seg * 6.2831853
			q := p.Pos.Add(cam.Right.Mul(s * cosf(ang))).Add(cam.Up.Mul(s * sinf(ang)))
			if have {
				g.R.Tris = append(g.R.Tris, Tri{P: [3]V3{p.Pos, prev, q}, C: col, A: a, Flags: flagDouble | flagUnlit})
			}
			prev = q
			have = true
		}
	}
}
