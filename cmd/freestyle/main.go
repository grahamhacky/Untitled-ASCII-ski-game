// SENJE Freestyle desktop launcher.
//
// The game itself is the single-file WebGL build in web/dist/index.html,
// embedded here. The launcher serves it on a fixed local port (so saves and
// settings, which live in the page's local storage, persist between runs)
// and opens it in a chromeless app window of Edge or Chrome with its own
// profile. The page sends a heartbeat; when the window is closed the
// heartbeat stops and the launcher exits.
//
// Build (from the repository root):
//
//	cd web && npm run desktop
package main

import (
	_ "embed"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed game.html
var gameHTML string

const (
	port     = 47811 // fixed, so the page origin (and its saves) never changes
	appTitle = "SENJE Freestyle"
)

// heartbeat posted by the page; also tells a second launcher we are running
const beat = `<script>(function(){function b(){fetch('/senje-alive',{method:'POST',cache:'no-store'}).catch(function(){})}b();setInterval(b,2000);})();</script>`

var (
	mu       sync.Mutex
	lastBeat time.Time
)

func main() {
	url := fmt.Sprintf("http://127.0.0.1:%d/", port)
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		// already running: just open another window onto it
		if ping(url) {
			if _, err := openWindow(url); err != nil {
				fail("Could not open a window for the game.\n\n" + err.Error())
			}
			return
		}
		fail(fmt.Sprintf("Port %d on this computer is in use by another program, so the game cannot start.", port))
	}

	page := strings.Replace(gameHTML, "</body>", beat+"</body>", 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && r.URL.Path != "/index.html" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		fmt.Fprint(w, page)
	})
	mux.HandleFunc("/senje-alive", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		lastBeat = time.Now()
		mu.Unlock()
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
	})
	go http.Serve(ln, mux)

	proc, err := openWindow(url)
	if err != nil {
		fail("Could not open a window for the game.\n\n" + err.Error())
	}
	exited := make(chan struct{})
	if proc != nil {
		go func() { proc.Wait(); close(exited) }()
	}

	start := time.Now()
	procDone := false
	for {
		time.Sleep(time.Second)
		select {
		case <-exited:
			procDone = true
		default:
		}
		mu.Lock()
		lb := lastBeat
		mu.Unlock()
		switch {
		case lb.IsZero():
			// the window never loaded the game
			if time.Since(start) > 90*time.Second {
				return
			}
		case procDone && time.Since(lb) > 8*time.Second:
			// our window closed and nothing else is showing the game
			return
		case time.Since(lb) > 120*time.Second:
			// a window we do not own (default browser) went away
			return
		}
	}
}

func ping(url string) bool {
	c := http.Client{Timeout: 2 * time.Second}
	r, err := c.Post(url+"senje-alive", "text/plain", nil)
	if err != nil {
		return false
	}
	r.Body.Close()
	return r.StatusCode == http.StatusNoContent
}

// openWindow starts an app-mode browser window. It returns the process when
// it launched one of its own, or nil when it fell back to the default browser.
func openWindow(url string) (*exec.Cmd, error) {
	if exe := findBrowser(); exe != "" {
		profile := filepath.Join(dataDir(), "window")
		os.MkdirAll(profile, 0o755)
		cmd := exec.Command(exe,
			"--app="+url,
			"--user-data-dir="+profile,
			"--start-maximized",
			"--no-first-run",
			"--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required",
			"--disable-background-timer-throttling",
			"--disable-renderer-backgrounding",
			"--disable-backgrounding-occluded-windows",
			"--ignore-gpu-blocklist",
			"--disable-features=Translate",
		)
		if err := cmd.Start(); err == nil {
			return cmd, nil
		}
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	return nil, cmd.Start()
}

func findBrowser() string {
	var cands []string
	switch runtime.GOOS {
	case "windows":
		roots := []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")}
		rels := []string{
			`Microsoft\Edge\Application\msedge.exe`,
			`Google\Chrome\Application\chrome.exe`,
			`BraveSoftware\Brave-Browser\Application\brave.exe`,
		}
		for _, rel := range rels {
			for _, root := range roots {
				if root != "" {
					cands = append(cands, filepath.Join(root, rel))
				}
			}
		}
	case "darwin":
		cands = []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
		}
	default:
		for _, n := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"} {
			if p, err := exec.LookPath(n); err == nil {
				cands = append(cands, p)
			}
		}
	}
	for _, c := range cands {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func dataDir() string {
	if d, err := os.UserConfigDir(); err == nil {
		return filepath.Join(d, "SENJE Freestyle")
	}
	return filepath.Join(os.TempDir(), "SENJE Freestyle")
}

func fail(msg string) {
	showError(appTitle, msg)
	os.Exit(1)
}
