package game

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

// Detail levels for the per-pixel snow texture.
const (
	DetailLow = iota
	DetailNormal
	DetailHigh
)

// Render scales, sharpest first. Levels 0 and 1 render above the 1280x720 UI
// and are resolved down to it, which supersamples the edges.
const (
	Render1920 = iota
	Render1600
	Render1280
	Render960
	Render640
)

type Settings struct {
	Sound      float32 `json:"sound"`      // 0..1
	Detail     int     `json:"detail"`     // DetailLow .. DetailHigh
	Fullscreen bool    `json:"fullscreen"` // mirror of the window mode
	Render     int     `json:"render"`     // Render1920 .. Render640, -1 = pick at start-up
}

// SaveData is everything that survives a restart: records and preferences.
type SaveData struct {
	Best       float64   `json:"best"`
	BestTime   float32   `json:"best_time"`
	BestSplits []float32 `json:"best_splits"`
	Runs       int       `json:"runs"`
	Settings   Settings  `json:"settings"`
}

func defaultSave() SaveData {
	return SaveData{Settings: Settings{Sound: 0.8, Detail: DetailNormal, Render: -1}}
}

func saveFilePath() (string, error) {
	d, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(d, "Senje")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(dir, "save.json"), nil
}

func loadSave() SaveData {
	s := defaultSave()
	p, err := saveFilePath()
	if err != nil {
		return s
	}
	b, err := os.ReadFile(p)
	if err != nil {
		// one release wrote a bare best score in best.txt; keep it
		if legacy := filepath.Join(filepath.Dir(p), "best.txt"); legacy != "" {
			if lb, lerr := os.ReadFile(legacy); lerr == nil {
				var v float64
				if _, serr := fmt.Sscanf(string(lb), "%f", &v); serr == nil {
					s.Best = v
				}
			}
		}
		return s
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return defaultSave()
	}
	if s.Settings.Sound < 0 {
		s.Settings.Sound = 0
	}
	if s.Settings.Sound > 1 {
		s.Settings.Sound = 1
	}
	if s.Settings.Detail < DetailLow || s.Settings.Detail > DetailHigh {
		s.Settings.Detail = DetailNormal
	}
	if s.Settings.Render < -1 || s.Settings.Render > Render640 {
		s.Settings.Render = -1
	}
	return s
}

// persist writes the save file. Failures are silent: a missing profile only
// costs records, it must never interrupt a run.
func (g *Game) persist() {
	p, err := saveFilePath()
	if err != nil {
		return
	}
	b, err := json.MarshalIndent(g.Save, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(p, b, 0o644)
}

// detailDist is how far from the camera the per-pixel snow texture survives.
func detailDist(level int) float32 {
	switch level {
	case DetailLow:
		return 20
	case DetailHigh:
		return 48
	default:
		return 32
	}
}
