package game

import (
	"math"
	"math/rand"
)

const (
	WorldLen = 9000
	BaseStep = 4
)

const (
	featKicker = iota
	featDrop
)

type Feature struct {
	Kind       int
	X0, Z      float32
	Len, Gap   float32
	LandLen    float32
	Wid, LandW float32
	H          float32
	lip        float32
	landStart  float32
}

type Prop struct {
	X, Z   float32
	Y      float32
	Scale  float32
	Rot    float32
	Kind   int
	Radius float32
}

type Gate struct {
	X    float32
	Zone int
}

type Zone struct {
	Name  string
	Sub   string
	Start float32
	End   float32
	Slope float32
	Tree  float32
	Feat  float32
	Big   bool
}

type World struct {
	Seed   int64
	base   []float32
	feats  []Feature
	bucket [][]int32
	propc  [][]int32
	Zones  []Zone
	Trees  []Prop
	Rocks  []Prop
	Gates  []Gate
	Rails  []Rail
	finish float32
}

const featBucket = 64
const propBucket = 24

func NewWorld(seed int64) *World {
	w := &World{Seed: seed}
	w.Zones = []Zone{
		{"FIRST TRACK", "ROLLING GROOMERS", 0, 750, 0.265, 0.35, 0.5, false},
		{"PINE FIELDS", "GLADES AND LITTLE HITS", 750, 1500, 0.278, 1.0, 1.0, false},
		{"THE SPINE", "RIDGE RUN", 1500, 2250, 0.318, 0.55, 1.2, false},
		{"BONEYARD", "ROCKS AND STUMPS", 2250, 3000, 0.342, 0.75, 1.1, false},
		{"AIRPORT", "BIG KICKERS", 3000, 3750, 0.302, 0.25, 1.6, true},
		{"WHITEOUT", "NO VISIBILITY, NO BRAKES", 3750, 4500, 0.290, 0.15, 0.8, false},
		{"THE GLADES", "TIGHT TREES", 4500, 5250, 0.328, 1.35, 1.0, false},
		{"ICE COAST", "FAST AND BLUE", 5250, 6000, 0.392, 0.20, 0.7, false},
		{"AVALANCHE FIELD", "DEBRIS AND DROPS", 6000, 6750, 0.348, 0.45, 1.5, false},
		{"HOT LIPS", "THE BIG ONE", 6750, 7500, 0.309, 0.20, 1.4, true},
		{"NIGHT RIDGE", "LAST LIGHT", 7500, 8250, 0.335, 0.95, 1.1, false},
		{"SUMMIT GATE", "THE LAST LIP", 8250, 9000, 0.296, 0.30, 0.9, false},
	}
	rng := rand.New(rand.NewSource(seed))

	// base profile: cumulative drop with per-zone slope and gentle undulation
	n := WorldLen/BaseStep + 260
	w.base = make([]float32, n)
	h := float32(120)
	for i := 1; i < n; i++ {
		x := float32(i * BaseStep)
		sl := w.slopeAt(x)
		h -= sl * BaseStep * (1 + 0.18*float32(math.Sin(float64(x)*0.0041)))
		w.base[i] = h
	}
	// keep start plateaus at 0 for the title screen
	w.base[0] = 120

	// features
	w.bucket = make([][]int32, WorldLen/featBucket+2)
	for _, z := range w.Zones {
		x := z.Start + 90
		for x < z.End-120 {
			f := Feature{}
			f.X0 = x
			f.Z = float32(float32(rng.Float64())*2-1) * 16
			if float32(rng.Float64()) < 0.18 {
				f.Z = float32(float32(rng.Float64())*2-1) * 46
			}
			if z.Big && float32(rng.Float64()) < 0.62 {
				f.Kind = featKicker
				f.Len = float32(18 + float32(rng.Float64())*8)
				f.Gap = float32(8 + float32(rng.Float64())*8)
				f.H = float32(2.4 + float32(rng.Float64())*1.0)
				f.Wid = float32(22 + float32(rng.Float64())*14)
				f.LandLen = float32(26 + float32(rng.Float64())*14)
				f.LandW = f.Wid * 1.5
			} else {
				switch {
				case float32(rng.Float64()) < 0.55:
					f.Kind = featKicker
					f.Len = float32(14 + float32(rng.Float64())*8)
					f.Gap = float32(4 + float32(rng.Float64())*6)
					f.H = float32(1.2 + float32(rng.Float64())*1.0)
					f.Wid = float32(16 + float32(rng.Float64())*12)
					f.LandLen = float32(18 + float32(rng.Float64())*10)
					f.LandW = f.Wid * 1.4
				default:
					f.Kind = featDrop
					f.Len = 6
					f.H = float32(1.6 + float32(rng.Float64())*4.2)
					f.Wid = float32(20 + float32(rng.Float64())*20)
					f.Gap = 0
				}
			}
			w.addFeat(f)
			step := 120 + float32(rng.Float64())*130
			if z.Feat > 1.2 {
				step = 85 + float32(rng.Float64())*70
			}
			x += step
		}
	}
	// hand-placed opening hits so every run starts with air
	w.addFeat(Feature{Kind: featKicker, X0: 200, Z: 0, Len: 20, Gap: 6, H: 1.8, Wid: 26, LandLen: 24, LandW: 40})
	w.addFeat(Feature{Kind: featKicker, X0: 520, Z: -5, Len: 22, Gap: 8, H: 2.2, Wid: 30, LandLen: 26, LandW: 44})
	w.addFeat(Feature{Kind: featKicker, X0: 1150, Z: 6, Len: 24, Gap: 10, H: 2.6, Wid: 30, LandLen: 30, LandW: 46})
	w.finish = WorldLen - 80

	// trees and rocks
	w.propc = make([][]int32, WorldLen/propBucket+2)
	for x := float32(30); x < WorldLen-20; x += 7 {
		z := w.zoneAt(x)
		for lat := float32(-190); lat <= 190; lat += 8 {
			// keep the groomed corridor clear: hazards live off the racing line
			if absf(lat) < 16 {
				continue
			}
			dens := 0.10 + z.Tree*0.22
			if absf(lat) < 30 {
				dens *= 0.10
			}
			// clumping
			cl := vnoise(x*0.02, lat*0.02)
			if float32(rng.Float64()) > dens*cl*1.9 {
				continue
			}
			tr := Prop{
				X:     x + float32(float32(rng.Float64())*6-3),
				Z:     lat + float32(float32(rng.Float64())*6-3),
				Scale: float32(0.75 + float32(rng.Float64())*0.85),
				Rot:   float32(float32(rng.Float64()) * 6.28),
				Kind:  0,
			}
			tr.Y = w.H(tr.X, tr.Z)
			tr.Radius = 0.55 * tr.Scale
			w.Trees = append(w.Trees, tr)
			pi := int32(len(w.Trees) - 1)
			w.addProp(tr.X, tr.Z, pi, 0)
		}
		if float32(rng.Float64()) < 0.35 {
			lat := float32(float32(rng.Float64())*2-1) * 60
			if absf(lat) < 18 {
				lat = 18 + float32(rng.Float64())*20
			}
			rk := Prop{
				X:     x + float32(float32(rng.Float64())*8-4),
				Z:     lat,
				Scale: float32(0.7 + float32(rng.Float64())*1.5),
				Rot:   float32(float32(rng.Float64()) * 6.28),
				Kind:  1,
			}
			rk.Y = w.H(rk.X, rk.Z)
			rk.Radius = 1.1 * rk.Scale
			w.Rocks = append(w.Rocks, rk)
			w.addProp(rk.X, rk.Z, int32(len(w.Rocks)-1), 1)
		}
	}

	for x := float32(600); x < w.finish; x += 750 {
		w.Gates = append(w.Gates, Gate{X: x, Zone: int(x / 750)})
	}

	// park rails. They sit on the groomed corridor so a run can pick one up
	// without leaving the line, and they are clear of the hand-placed kickers.
	for _, rr := range []struct {
		x, z, yaw, ln float32
		style         int
	}{
		{330, 8, 0.06, 20, railPipe},
		{620, -10, -0.08, 16, railBox},
		{2520, 12, 0.05, 18, railPipe},
		{2760, -14, -0.09, 22, railBox},
		{3260, 6, 0.04, 24, railBox},
		{3540, -9, -0.06, 16, railPipe},
		{6960, 10, 0.05, 20, railPipe},
		{7180, -12, -0.05, 18, railBox},
		{7760, 8, 0.03, 16, railPipe},
	} {
		w.addRail(rr.x, rr.z, rr.yaw, rr.ln, rr.style)
	}
	return w
}

func (w *World) addFeat(f Feature) {
	f.landStart = f.X0 + f.Len + f.Gap
	w.feats = append(w.feats, f)
	idx := int32(len(w.feats) - 1)
	lo := int(f.X0) / featBucket
	span := f.Len + f.Gap + f.LandLen + 12
	if f.Kind == featDrop {
		// a drop stays in the surface for its whole runout, so it has to be
		// registered everywhere that runout reaches
		span = 130
	}
	hi := int(f.X0+span) / featBucket
	if lo < 0 {
		lo = 0
	}
	if hi >= len(w.bucket) {
		hi = len(w.bucket) - 1
	}
	for b := lo; b <= hi; b++ {
		w.bucket[b] = append(w.bucket[b], idx)
	}
}

func (w *World) addProp(x, z float32, idx int32, kind int) {
	bx := int(x) / propBucket
	if bx < 0 {
		bx = 0
	}
	if bx >= len(w.propc) {
		bx = len(w.propc) - 1
	}
	w.propc[bx] = append(w.propc[bx], idx|int32(kind)<<24)
}

func (w *World) slopeAt(x float32) float32 {
	z := w.zoneAt(x)
	return z.Slope
}

func (w *World) zoneAt(x float32) *Zone {
	if x < 0 {
		x = 0
	}
	i := int(x / 750)
	if i >= len(w.Zones) {
		i = len(w.Zones) - 1
	}
	return &w.Zones[i]
}

func (w *World) baseAt(x float32) float32 {
	if x < 0 {
		x = 0
	}
	f := x / BaseStep
	i := int(f)
	if i >= len(w.base)-1 {
		i = len(w.base) - 2
	}
	t := f - float32(i)
	return w.base[i] + (w.base[i+1]-w.base[i])*t
}

// H returns the terrain height at world (x,z).
func (w *World) H(x, z float32) float32 {
	h := w.baseAt(x)
	az := absf(z)

	// piste: groomed, slightly concave with soft rollers
	concave := float32(0)
	if az < 30 {
		concave = az * az * 0.0016
	}
	h += concave
	h += 1.15 * float32(math.Sin(float64(x)*0.072)) * (1 - sstep(20, 36, az))
	h += 0.55 * float32(math.Sin(float64(x)*0.165+1.1)) * (1 - sstep(18, 32, az))
	h += 0.22 * float32(math.Sin(float64(x)*0.42+0.4)) * (1 - sstep(16, 28, az))

	// off-piste rolls and banks
	edge := sstep(27, 58, az)
	if edge > 0 {
		bank := 3.2 * edge * (0.55 + 0.45*float32(math.Sin(float64(x)*0.017+float64(z)*0.01)))
		h += bank
		h += edge * (fbm2(x*0.021, z*0.021)*3.0 + fbm2(x*0.075+5, z*0.075)*0.55)
	}

	// features
	if x >= 0 {
		b := int(x) / featBucket
		if b >= 0 && b < len(w.bucket) {
			for _, fi := range w.bucket[b] {
				f := &w.feats[fi]
				h += f.height(x, z)
			}
		}
	}
	return h
}

func (f *Feature) height(x, z float32) float32 {
	dz := absf(z - f.Z)
	switch f.Kind {
	case featKicker:
		wt := 1 - sstep(f.Wid*0.42, f.Wid*0.62, dz)
		add := float32(0)
		if wt > 0 {
			if x >= f.X0 && x < f.X0+f.Len {
				t := (x - f.X0) / f.Len
				add = f.H * t * (0.5 + 0.5*t*t) * wt
			}
			lx := f.landStart
			if x >= lx+1 && x < lx+f.LandLen+4 {
				lw := 1 - sstep(f.LandW*0.4, f.LandW*0.62, dz)
				knuckle := float32(16)
				prof := float32(0)
				switch {
				case x < lx+knuckle:
					prof = sstep(lx+1, lx+knuckle, x)
				default:
					t := (x - lx - knuckle) / (f.LandLen - knuckle)
					prof = 1 - smoothstep(t)
				}
				add += f.H * 0.55 * prof * lw
			}
		}
		return add
	case featDrop:
		wt := 1 - sstep(f.Wid*0.35, f.Wid*0.6, dz)
		if x > f.X0 && wt > 0 {
			d := x - f.X0
			// fall away at the lip, hold a shelf, then ease back to the base grade
			// the shelf runs out over a long ramp: a real cliff landing keeps
			// going downhill instead of bucking the rider into a counter-slope
			return -f.H * sstep(0, 2.6, d) * (1 - sstep(28, 118, d)) * wt
		}
	}
	return 0
}

// Normal returns the up-facing surface normal at (x,z).
func (w *World) Normal(x, z float32) V3 {
	e := float32(0.75)
	hx := w.H(x+e, z) - w.H(x-e, z)
	hz := w.H(x, z+e) - w.H(x, z-e)
	n := V3{-hx / (2 * e), 1, -hz / (2 * e)}
	return n.Norm()
}

// SlopeAngle returns the downhill slope in radians along +X.
func (w *World) SlopeAngle(x float32) float32 {
	return float32(math.Atan(float64(w.slopeAt(x))))
}

// PropsNear returns tree/rock indices within the x bucket around x.
func (w *World) propsBucket(x float32) []int32 {
	b := int(x) / propBucket
	if b < 0 {
		b = 0
	}
	if b >= len(w.propc) {
		b = len(w.propc) - 1
	}
	return w.propc[b]
}

func (w *World) TreeAt(i int32) *Prop { return &w.Trees[i] }
func (w *World) RockAt(i int32) *Prop { return &w.Rocks[i] }
func (w *World) FinishX() float32     { return w.finish }

// Features exposes the generated terrain features for tooling and tests.
func (w *World) Features() []Feature { return w.feats }

// PropsBucket exposes the spatial bucket of props near x for tooling.
func (w *World) PropsBucket(x float32) []int32 { return w.propsBucket(x) }
