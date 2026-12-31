// Windows 啟動器原始碼。只用標準函式庫；編譯：npm run launcher
package main

import (
	"bufio"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

var types = map[string]string{".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff"}

func fail(text string) {
	fmt.Println(text)
	os.Exit(1)
}

func openBrowser(url string) {
	if runtime.GOOS == "windows" {
		for _, app := range []string{`Google\Chrome\Application\chrome.exe`, `Microsoft\Edge\Application\msedge.exe`} {
			for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LocalAppData"} {
				exe := filepath.Join(os.Getenv(env), app)
				if os.Getenv(env) == "" {
					continue
				}
				if _, err := os.Stat(exe); err == nil && exec.Command(exe, url).Start() == nil {
					return
				}
			}
		}
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	} else if runtime.GOOS == "darwin" {
		_ = exec.Command("open", url).Start()
	}
}

func main() {
	self, err := os.Executable()
	if err != nil {
		fail(err.Error())
	}
	here := filepath.Dir(self)
	dir := filepath.Join(here, "..", "dist")
	if _, err := os.Stat(filepath.Join(dir, "index.html")); err != nil {
		fail("Please unzip the whole folder first.")
	}
	root, err := os.OpenRoot(dir) // 作業系統層級限制在 dist 內
	if err != nil {
		fail(err.Error())
	}
	headers := map[string]string{}
	hf, err := os.Open(filepath.Join(here, "headers.txt"))
	if err != nil {
		fail(err.Error())
	}
	for sc := bufio.NewScanner(hf); sc.Scan(); {
		if k, v, ok := strings.Cut(sc.Text(), ":"); ok {
			headers[k] = strings.TrimSpace(v)
		}
	}
	hf.Close()

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for k, v := range headers {
			w.Header().Set(k, v)
		}
		if host, _, _ := strings.Cut(r.Host, ":"); host != "localhost" && host != "127.0.0.1" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		f, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil || info.IsDir() {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		t := types[strings.ToLower(path.Ext(name))]
		if t == "" {
			t = "application/octet-stream"
		}
		w.Header().Set("Content-Type", t)
		http.ServeContent(w, r, name, info.ModTime(), f)
	})
	for port := 5188; port < 5208; port++ {
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			continue
		}
		url := fmt.Sprintf("http://localhost:%d/", port)
		fmt.Printf("\n  Wanyu is running: %s\n  Close this window to stop.\n\n", url)
		if os.Getenv("NO_OPEN") == "" {
			openBrowser(url)
		}
		server := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
		fail(server.Serve(l).Error())
	}
	fail("No free port.")
}
