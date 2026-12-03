package main

import (
	"bytes"
	"encoding/binary"
	"math"
	"math/rand/v2"

	"github.com/hajimehoshi/ebiten/v2/audio"

	"senje/game"
)

const sampleRate = 44100

// Sfx is a tiny procedural synth: no assets, no decoder, just generated PCM.
type Sfx struct {
	ctx   *audio.Context
	ok    bool
	wind  *audio.Player
	carve *audio.Player

	land   *audio.Player
	jump   *audio.Player
	crash  *audio.Player
	chime  *audio.Player
	gong   *audio.Player
	finish *audio.Player

	prevAir    bool
	prevCrash  float32
	prevState  int
	prevTricks int
	prevZone   int
}

func NewSfx() (s *Sfx) {
	s = &Sfx{}
	defer func() {
		if recover() != nil {
			s.ok = false
		}
	}()
	s.ctx = audio.NewContext(sampleRate)
	s.wind = s.loop(windSample(2.0))
	s.carve = s.loop(carveSample(0.75))
	s.land = s.oneShot(thudSample())
	s.jump = s.oneShot(whooshSample())
	s.crash = s.oneShot(crashSample())
	s.chime = s.oneShot(chimeSample())
	s.gong = s.oneShot(gongSample())
	s.finish = s.oneShot(finishSample())
	s.ok = s.wind != nil
	if s.wind != nil {
		s.wind.SetVolume(0)
		s.wind.Play()
	}
	if s.carve != nil {
		s.carve.SetVolume(0)
		s.carve.Play()
	}
	return s
}

func (s *Sfx) loop(data []byte) *audio.Player {
	p, err := audio.NewPlayer(s.ctx, audio.NewInfiniteLoop(bytes.NewReader(data), int64(len(data))))
	if err != nil {
		return nil
	}
	return p
}

func (s *Sfx) oneShot(data []byte) *audio.Player {
	return audio.NewPlayerFromBytes(s.ctx, data)
}

func (s *Sfx) play(p *audio.Player, vol float64) {
	if p == nil {
		return
	}
	_ = p.Rewind()
	p.SetVolume(vol)
	p.Play()
}

func (s *Sfx) Update(g *game.Game) {
	if !s.ok {
		return
	}
	master := 0.85 * float64(g.Save.Settings.Sound)
	if g.State != game.StateRide {
		master = 0.32
	}
	spd := float64(g.Sk.Vel.Len())
	windV := (0.03 + math.Min(1, spd/42)*0.36) * master
	carveV := 0.0
	if !g.Sk.Air && g.Sk.CrashT == 0 && g.State == game.StateRide {
		carveV = math.Min(1, spd/30) * 0.18 * master * (0.4 + 0.6*float64(g.Sk.Skid))
	}
	if s.wind != nil {
		s.wind.SetVolume(windV)
	}
	if s.carve != nil {
		s.carve.SetVolume(carveV)
	}

	if g.Sk.CrashT > 0 && s.prevCrash <= 0 {
		s.play(s.crash, 0.55)
	}
	if g.State == game.StateFinish && s.prevState != game.StateFinish {
		s.play(s.finish, 0.5)
	}
	if g.Sk.Air && !s.prevAir && g.Sk.CrashT == 0 && g.State == game.StateRide {
		s.play(s.jump, 0.22)
	}
	if !g.Sk.Air && s.prevAir && g.Sk.CrashT == 0 {
		s.play(s.land, 0.30)
	}
	if g.Run.Tricks > s.prevTricks {
		s.play(s.chime, 0.38)
	}
	zi := int(g.Sk.Pos.X / 750)
	if zi != s.prevZone && g.State == game.StateRide {
		s.play(s.gong, 0.24)
	}

	s.prevAir = g.Sk.Air
	s.prevCrash = g.Sk.CrashT
	s.prevState = g.State
	s.prevTricks = g.Run.Tricks
	s.prevZone = zi
}

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

func pcm(frames int, f func(i int) float64) []byte {
	buf := make([]byte, frames*4)
	for i := 0; i < frames; i++ {
		v := f(i)
		if v > 1 {
			v = 1
		}
		if v < -1 {
			v = -1
		}
		s := int16(v * 0.9 * 32767)
		binary.LittleEndian.PutUint16(buf[i*4:], uint16(s))
		binary.LittleEndian.PutUint16(buf[i*4+2:], uint16(s))
	}
	return buf
}

// periodic returns a seamlessly loopable pseudo-noise made of sine partials.
func periodic(dur float64, seed uint64, hi float64, parts int) func(float64) float64 {
	n := dur
	rng := rand.New(rand.NewPCG(seed, seed*6364136223846793005))
	type par struct{ f, a, p float64 }
	ps := make([]par, parts)
	for i := range ps {
		base := (1.0 + rng.Float64()*(hi-1.0)) / n
		f := math.Max(1, math.Round(base*n)) / n
		ps[i] = par{f: f, a: 1 / math.Pow(f*8, 0.75), p: rng.Float64() * 2 * math.Pi}
	}
	var norm float64
	for _, p := range ps {
		norm += p.a
	}
	return func(t float64) float64 {
		var s float64
		for _, p := range ps {
			s += math.Sin(2*math.Pi*p.f*t+p.p) * p.a
		}
		return s / norm
	}
}

func windSample(dur float64) []byte {
	a := periodic(dur, 11, 700, 42)
	b := periodic(dur, 12, 2400, 24)
	n := int(dur * sampleRate)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		mod := 0.65 + 0.35*math.Sin(2*math.Pi*t/dur*2)
		return (a(t)*0.85 + b(t)*0.25) * mod * 0.9
	})
}

func carveSample(dur float64) []byte {
	a := periodic(dur, 21, 9000, 60)
	n := int(dur * sampleRate)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		env := 0.85 + 0.15*math.Sin(2*math.Pi*t/dur*6)
		return a(t) * env
	})
}

func thudSample() []byte {
	n := int(0.42 * sampleRate)
	noise := periodic(0.42, 31, 1800, 30)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		env := math.Exp(-t * 13)
		body := math.Sin(2*math.Pi*(64-t*40)*t) * math.Exp(-t*8)
		return (body*0.85 + noise(t)*0.35*math.Exp(-t*22)) * env
	})
}

func whooshSample() []byte {
	n := int(0.34 * sampleRate)
	a := periodic(0.34, 41, 5000, 48)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		env := math.Sin(math.Pi * math.Min(1, t/0.34))
		return a(t) * env * 0.75
	})
}

func crashSample() []byte {
	n := int(0.7 * sampleRate)
	a := periodic(0.7, 51, 7000, 64)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		env := math.Exp(-t * 5)
		hit := math.Sin(2*math.Pi*(48-t*20)*t) * math.Exp(-t*7)
		return (a(t)*0.55*math.Exp(-t*9) + hit*0.9) * env
	})
}

func chimeSample() []byte {
	n := int(0.55 * sampleRate)
	freqs := []float64{784, 1046, 1318}
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		var s float64
		for k, f := range freqs {
			d := t - float64(k)*0.055
			if d < 0 {
				continue
			}
			s += math.Sin(2*math.Pi*f*d) * math.Exp(-d*9) * 0.4
		}
		return s
	})
}

func gongSample() []byte {
	n := int(1.6 * sampleRate)
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		s := math.Sin(2*math.Pi*196*t)*0.5 + math.Sin(2*math.Pi*293.6*t)*0.3 + math.Sin(2*math.Pi*392*t)*0.2
		return s * math.Exp(-t*2.4) * 0.6
	})
}

func finishSample() []byte {
	n := int(2.2 * sampleRate)
	freqs := []float64{261.6, 329.6, 392.0, 523.2}
	return pcm(n, func(i int) float64 {
		t := float64(i) / sampleRate
		var s float64
		for k, f := range freqs {
			d := t - float64(k)*0.09
			if d < 0 {
				continue
			}
			s += math.Sin(2*math.Pi*f*d) * math.Exp(-d*1.6) * 0.3
		}
		return s
	})
}
