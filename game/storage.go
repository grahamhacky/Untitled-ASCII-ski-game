package game

import (
	"os"
	"path/filepath"
)

func bestFilePath() (string, error) {
	d, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(d, "Senje")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(dir, "best.txt"), nil
}

func readFileString(p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		return ""
	}
	return string(b)
}

func writeFileString(p, s string) error {
	return os.WriteFile(p, []byte(s), 0o644)
}
