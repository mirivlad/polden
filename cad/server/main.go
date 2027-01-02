package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const defaultAssets = "/usr/share/polden"

type config struct {
	assets    string
	listen    string
	dataDir   string
	owner     *url.URL
	cad       string
	frames    string
	accounts  accountConfig
	workspace map[string]bool
	devices   map[string]bool
}

func loopback(host string) bool {
	if host == "localhost" {
		return true
	}
	return net.ParseIP(strings.Trim(host, "[]")).IsLoopback()
}

func configFromEnv(getenv func(string) string) (config, error) {
	c := config{assets: getenv("POLDEN_ASSETS_DIR"), listen: getenv("POLDEN_LISTEN"), dataDir: getenv("POLDEN_DATA_DIR")}
	if c.assets == "" {
		c.assets = defaultAssets
	}
	mode, public := getenv("REGISTRATION_MODE"), getenv("POLDEN_PUBLIC_URL")
	if getenv("POLDEN_PLATFORM") == "1" && public == "" {
		return c, errors.New("missing platform POLDEN_PUBLIC_URL")
	}
	if mode == "" && public != "" {
		mode = "closed"
	}
	if mode != "" && mode != "disabled" {
		if c.dataDir == "" || getenv("POLDEN_OWNER_ORIGIN") != "" {
			return c, errors.New("account mode requires POLDEN_DATA_DIR and POLDEN_PUBLIC_URL instead of POLDEN_OWNER_ORIGIN")
		}
		if bind := getenv("POLDEN_BIND"); bind != "" && !loopback(bind) {
			return c, errors.New("expose the account service through HTTPS; POLDEN_BIND must be loopback")
		}
		var err error
		if c.accounts, err = readAccountConfig(mode, getenv); err != nil {
			return c, err
		}
		if c.owner, err = publicOrigin(public); err != nil {
			return c, err
		}
		c.workspace = make(map[string]bool)
		for _, address := range strings.Fields(getenv("POLDEN_WORKSPACE_ORIGINS")) {
			origin, err := publicOrigin(address)
			if err != nil {
				return c, errors.New("POLDEN_WORKSPACE_ORIGINS requires space-separated HTTPS origins")
			}
			if origin.Hostname() == c.owner.Hostname() && origin.Host != c.owner.Host {
				return c, errors.New("use a separate hostname for each workspace tool")
			}
			c.workspace[origin.String()] = true
		}
		c.devices = make(map[string]bool)
		for _, address := range strings.Fields(getenv("POLDEN_DEVICE_ORIGINS")) {
			origin, err := publicOrigin(address)
			if err != nil || !c.workspace[origin.String()] {
				return c, errors.New("POLDEN_DEVICE_ORIGINS must be a subset of POLDEN_WORKSPACE_ORIGINS")
			}
			c.devices[origin.String()] = true
		}
		if getenv("POLDEN_PLATFORM") == "1" {
			if err := c.configurePlatform(getenv); err != nil {
				return c, err
			}
		}
		if c.listen == "" {
			c.listen = "127.0.0.1:8080"
		}
		return c, nil
	}
	if public != "" {
		return c, errors.New("REGISTRATION_MODE=disabled cannot use POLDEN_PUBLIC_URL")
	}
	origin := getenv("POLDEN_OWNER_ORIGIN")
	if c.dataDir == "" {
		if origin != "" {
			return c, errors.New("set POLDEN_DATA_DIR to enable personal projects")
		}
		if c.listen == "" {
			c.listen = ":8080"
		}
		return c, nil
	}
	if c.listen == "" {
		c.listen = "127.0.0.1:8080"
	}
	host, _, err := net.SplitHostPort(c.listen)
	if err != nil {
		return c, fmt.Errorf("invalid POLDEN_LISTEN: %w", err)
	}
	bind := getenv("POLDEN_BIND")
	if (bind != "" || host == "") && !loopback(bind) {
		return c, errors.New("personal projects require a loopback POLDEN_BIND")
	}
	if host != "" && !loopback(host) {
		return c, errors.New("use a loopback POLDEN_LISTEN or forward a container port through a loopback POLDEN_BIND")
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || !loopback(u.Hostname()) || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || (u.Scheme != "http" && u.Scheme != "https") {
		return c, errors.New("set POLDEN_OWNER_ORIGIN to the exact loopback origin, for example http://127.0.0.1:8086")
	}
	if p := u.Port(); p != "" {
		port, err := strconv.Atoi(p)
		if err != nil || port < 1 || port > 65535 {
			return c, errors.New("POLDEN_OWNER_ORIGIN has an invalid port")
		}
	}
	c.owner = u
	return c, nil
}

func handler(c config, s *store, assets fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("GET /api/v1/status", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if s != nil && !ownerOrigin(c, r) {
			replyError(w, http.StatusForbidden, "Use the configured loopback address")
			return
		}
		state := map[string]any{"projects": s != nil, "accounts": c.accounts.mode != ""}
		if s != nil {
			state["installation"] = s.installation
		}
		reply(w, http.StatusOK, state)
	})
	if s != nil {
		projects := projectAPI{store: s, ownerID: localProjectOwner}
		if c.accounts.mode != "" {
			auth := newAccountAPI(c, s)
			if len(c.workspace) > 0 {
				mux.HandleFunc("GET /api/v1/workspace/session", auth.workspaceSession)
			}
			if len(c.devices) > 0 {
				mux.HandleFunc("/api/v1/workspace/devices", auth.deviceRequests)
				mux.HandleFunc("/api/v1/workspace/devices/{device}", auth.deviceRequests)
			}
			mux.Handle("/api/v1/account/", auth.routes())
			mux.Handle("/api/v1/public/", projects.publicRoutes(c, auth.projectScope))
			mux.Handle("/api/v1/", projects.routes(c, auth.projectScope))
		} else {
			mux.Handle("/api/v1/", projects.routes(c, nil))
		}
	}
	mux.HandleFunc("/api/", http.NotFound)
	files := http.FileServerFS(assets)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/session.html" {
			w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
			w.Header().Set("Referrer-Policy", "no-referrer")
		}
		if r.URL.Path == "/index.html" {
			// The service worker caches this URL as the offline navigation fallback.
			r = r.Clone(r.Context())
			r.URL.Path, r.URL.RawPath = "/", ""
		}
		files.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if c.cad != "" {
			if !c.platformHeaders(w, r) {
				return
			}
		} else {
			w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
			w.Header().Set("Cross-Origin-Embedder-Policy", "require-corp")
			w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		}
		mux.ServeHTTP(w, r)
	})
}

func checkDataPath(assets, data string) error {
	publicDir, err := filepath.EvalSymlinks(assets)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(data, 0700); err != nil {
		return err
	}
	privateDir, err := filepath.EvalSymlinks(data)
	if err != nil {
		return err
	}
	publicDir, err = filepath.Abs(publicDir)
	if err != nil {
		return err
	}
	privateDir, err = filepath.Abs(privateDir)
	if err != nil {
		return err
	}
	relative, err := filepath.Rel(publicDir, privateDir)
	if err != nil {
		return err
	}
	if relative != ".." && !strings.HasPrefix(relative, ".."+string(os.PathSeparator)) {
		return errors.New("POLDEN_DATA_DIR must be outside the public assets directory")
	}
	return nil
}

func run(args []string) error {
	if len(args) != 0 {
		dir := os.Getenv("POLDEN_DATA_DIR")
		if dir == "" || len(args) != 2 {
			return errors.New("set POLDEN_DATA_DIR and use polden backup FILE, restore FILE, bootstrap-admin EMAIL, or move-local-projects EMAIL")
		}
		switch args[0] {
		case "backup":
			return snapshotDatabase(context.Background(), filepath.Join(dir, databaseName), args[1])
		case "restore":
			return restoreDatabase(context.Background(), args[1], dir)
		case "bootstrap-admin", "move-local-projects":
			assets := os.Getenv("POLDEN_ASSETS_DIR")
			if assets == "" {
				assets = defaultAssets
			}
			if err := checkDataPath(assets, dir); err != nil {
				return err
			}
			if args[0] == "bootstrap-admin" {
				return bootstrapAdmin(context.Background(), dir, args[1], os.Stdin)
			}
			return moveLocalProjects(context.Background(), dir, args[1])
		default:
			return errors.New("use polden backup FILE, restore FILE, bootstrap-admin EMAIL, or move-local-projects EMAIL")
		}
	}
	c, err := configFromEnv(os.Getenv)
	if err != nil {
		return err
	}
	assets, err := os.OpenRoot(c.assets)
	if err != nil {
		return err
	}
	defer assets.Close()
	var s *store
	if c.dataDir != "" {
		if err := checkDataPath(c.assets, c.dataDir); err != nil {
			return err
		}
		s, err = openStore(context.Background(), c.dataDir)
		if err != nil {
			return err
		}
		defer s.db.Close()
		if len(c.devices) > 0 {
			if err := s.enableDevices(context.Background()); err != nil {
				return err
			}
		}
		if c.accounts.mode == "" {
			if err := s.requireLocalProjects(context.Background()); err != nil {
				return err
			}
		}
	}
	if err := mime.AddExtensionType(".wasm", "application/wasm"); err != nil {
		return err
	}
	server := &http.Server{Addr: c.listen, Handler: handler(c, s, assets.FS()), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	signals, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stopped := make(chan error, 1)
	go func() {
		<-signals.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		stopped <- server.Shutdown(ctx)
	}()
	log.Printf("Serving Polden on %s", c.listen)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return <-stopped
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}
