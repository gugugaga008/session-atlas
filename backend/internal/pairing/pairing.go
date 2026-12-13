// Package pairing implements certificate-pinned LAN invitation generation and
// single-use peer exchange over HTTPS.
package pairing

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"sessionatlas/internal/config"
	"sessionatlas/internal/protocol"
)

type PeerRequest struct {
	DeviceID  string   `json:"device_id"`
	Name      string   `json:"name"`
	Addresses []string `json:"addresses"`
}

type InvitePayload struct {
	Endpoints []string `json:"endpoints"`
	Pin       string   `json:"pin"`
	Token     string   `json:"token"`
	Expires   int64    `json:"expires"`
}

// ipCandidate is one LAN address plus the sort keys derived from its adapter.
type ipCandidate struct {
	ip    string
	value [4]byte
	rank  int
	name  string
}

// isAllowedLANIP reports whether an IPv4 address belongs to a network that
// may be used for pairing or sync: RFC 1918 (wired/Wi-Fi/WireGuard/ZeroTier),
// RFC 6598 CGNAT (Tailscale/Headscale 100.64.0.0/10), loopback as a last
// resort, and link-local at the lowest priority. Go's net.IP.IsPrivate does
// not cover 100.64.0.0/10, which used to drop Tailscale adapters entirely.
// IsAllowedLANIP reports whether ip belongs to a private LAN, CGNAT (Tailscale),
// loopback, or link-local IPv4 range.
func IsAllowedLANIP(ip net.IP) bool {
	return isAllowedLANIP(ip)
}

func isAllowedLANIP(ip net.IP) bool {
	v4 := ip.To4()
	if v4 == nil {
		return false
	}
	switch {
	case v4.IsLoopback():
		return true
	case v4.IsLinkLocalUnicast():
		return true
	case v4[0] == 192 && v4[1] == 168:
		return true
	case v4[0] == 10:
		return true
	case v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31:
		return true
	case v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127: // RFC 6598 CGNAT
		return true
	default:
		return false
	}
}

// interfaceRank scores an adapter before its subnet: physical Ethernet / Wi-Fi
// first, VPN/overlay tunnels (Tailscale, WireGuard, ZeroTier) next, other
// non-tunnel interfaces after that, and host-local virtual bridges
// (Docker/WSL/Hyper-V/vmnet/awdl/llw) last.
func interfaceRank(name string, flags net.Flags) int {
	lower := strings.ToLower(name)
	// Overlay/VPN tunnel adapters follow physical NICs directly: tailscale*,
	// wg* (WireGuard), zt* (ZeroTier). macOS utun* is ambiguous (it carries
	// both VPNs and system tunnels), so it is not given this tier by name.
	for _, prefix := range []string{"tailscale", "wg", "zt"} {
		if strings.HasPrefix(lower, prefix) {
			return 1
		}
	}
	for _, prefix := range []string{
		"bridge", "veth", "docker", "awdl", "llw",
		"vmnet", "vboxnet", "anpi", "ap", "gif", "stf", "vethernet",
	} {
		if strings.HasPrefix(lower, prefix) {
			return 3
		}
	}
	// utun/tun/tap are ambiguous: on macOS a utun* adapter may carry a Tailscale
	// or WireGuard session (PointToPoint) or a system tunnel. Score them via
	// the P2P flag check below instead of a blanket prefix penalty.
	if flags&net.FlagPointToPoint != 0 {
		return 2
	}
	for _, prefix := range []string{"utun", "tun", "tap"} {
		if strings.HasPrefix(lower, prefix) {
			return 3
		}
	}
	// Windows names its physical adapters "Ethernet" / "Wi-Fi" / localized
	// variants; Linux uses eth*/wlan*/enp*/wlp*; macOS uses en*. All of them
	// fall through to the top tier below together with everything else that
	// is neither a known tunnel nor a known virtual bridge.
	if strings.HasPrefix(lower, "en") || strings.HasPrefix(lower, "eth") ||
		strings.HasPrefix(lower, "wlan") || strings.HasPrefix(lower, "enp") ||
		strings.HasPrefix(lower, "wlp") || strings.HasPrefix(lower, "ethernet") ||
		strings.Contains(lower, "wi-fi") || strings.Contains(lower, "以太网") ||
		strings.Contains(lower, "wlan") {
		return 0
	}
	return 1
}

// subnetRank orders private ranges: 192.168 > 10 > 172.16-31 > CGNAT
// (100.64.0.0/10, Tailscale & friends), then other allowed space;
// link-local is always last.
func subnetRank(ip net.IP) (int, bool) {
	if !isAllowedLANIP(ip) {
		return 0, false
	}
	if ip.To4() == nil {
		return 0, false
	}
	switch {
	case ip.IsLoopback():
		return 6, true
	case ip.IsLinkLocalUnicast():
		return 5, true
	case ip[0] == 192 && ip[1] == 168:
		return 0, true
	case ip[0] == 10:
		return 1, true
	case ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31:
		return 2, true
	case ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127:
		return 3, true
	default:
		return 4, true
	}
}

func makeIPCandidate(name string, flags net.Flags, ip net.IP) (ipCandidate, bool) {
	v4 := ip.To4()
	if v4 == nil {
		return ipCandidate{}, false
	}
	if !isAllowedLANIP(v4) || v4.IsLoopback() {
		return ipCandidate{}, false
	}
	var value [4]byte
	copy(value[:], v4)
	subnet, ok := subnetRank(v4)
	if !ok {
		return ipCandidate{}, false
	}
	return ipCandidate{
		ip:    v4.String(),
		value: value,
		rank:  interfaceRank(name, flags)*100 + subnet*10,
		name:  strings.ToLower(name),
	}, true
}

func sortIPCandidates(found []ipCandidate) []string {
	sort.SliceStable(found, func(i, j int) bool {
		if found[i].rank != found[j].rank {
			return found[i].rank < found[j].rank
		}
		if cmp := bytes.Compare(found[i].value[:], found[j].value[:]); cmp != 0 {
			return cmp < 0
		}
		if found[i].name != found[j].name {
			return found[i].name < found[j].name
		}
		return found[i].ip < found[j].ip
	})
	ips := make([]string, 0, len(found))
	for _, entry := range found {
		ips = append(ips, entry.ip)
	}
	if len(ips) == 0 {
		ips = []string{"127.0.0.1"}
	}
	return ips
}

// PrivateIPs lists LAN candidate addresses ordered by likelihood of reaching
// another physical device: physical en0/en1 first, then other adapters, and
// virtual/tunnel adapters (utun/bridge/awdl/...) at the tail. Link-local is
// last; loopback is only a final fallback.
func PrivateIPs() []string {
	var found []ipCandidate
	seen := map[string]int{}
	interfaces, err := net.Interfaces()
	if err != nil {
		return []string{"127.0.0.1"}
	}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ipNet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			candidate, ok := makeIPCandidate(iface.Name, iface.Flags, ipNet.IP)
			if !ok {
				continue
			}
			if idx, exists := seen[candidate.ip]; exists {
				if candidate.rank < found[idx].rank {
					found[idx] = candidate
				}
				continue
			}
			seen[candidate.ip] = len(found)
			found = append(found, candidate)
		}
	}
	return sortIPCandidates(found)
}

func OwnPeer(deviceID, deviceLabel string, listenPort int) PeerRequest {
	addresses := make([]string, 0)
	for _, ip := range PrivateIPs() {
		addresses = append(addresses, "tcp://"+net.JoinHostPort(ip, strconv.Itoa(listenPort)))
	}
	return PeerRequest{DeviceID: deviceID, Name: deviceLabel, Addresses: addresses}
}

func PairCertificate(dir string) (tls.Certificate, string, error) {
	certPath := filepath.Join(dir, "pair-cert.pem")
	keyPath := filepath.Join(dir, "pair-key.pem")
	if _, err := os.Stat(certPath); os.IsNotExist(err) {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return tls.Certificate{}, "", err
		}
		serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
		template := x509.Certificate{
			SerialNumber: serial,
			Subject:      pkix.Name{CommonName: "SessionAtlas pairing"},
			NotBefore:    time.Now().Add(-time.Hour),
			NotAfter:     time.Now().AddDate(10, 0, 0),
			KeyUsage:     x509.KeyUsageDigitalSignature,
			ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		}
		der, err := x509.CreateCertificate(rand.Reader, &template, &template, &key.PublicKey, key)
		if err != nil {
			return tls.Certificate{}, "", err
		}
		priv, _ := x509.MarshalPKCS8PrivateKey(key)
		if err = os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: priv}), 0600); err != nil {
			return tls.Certificate{}, "", err
		}
		if err = os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0600); err != nil {
			return tls.Certificate{}, "", err
		}
	}
	cert, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err != nil {
		return cert, "", err
	}
	digest := sha256.Sum256(cert.Certificate[0])
	return cert, hex.EncodeToString(digest[:]), nil
}

func CreateInvite(pairPort int, pairPin string) (InvitePayload, protocol.Invitation) {
	endpoints := make([]string, 0)
	for _, ip := range PrivateIPs() {
		endpoints = append(endpoints, "https://"+net.JoinHostPort(ip, strconv.Itoa(pairPort))+"/pair")
	}
	payload := InvitePayload{
		Endpoints: endpoints,
		Pin:       pairPin,
		Token:     config.RandomHex(12) + config.RandomHex(12),
		Expires:   time.Now().Add(10 * time.Minute).Unix(),
	}
	b, _ := json.Marshal(payload)
	link := "session-atlas://pair?data=" + base64.RawURLEncoding.EncodeToString(b)
	return payload, protocol.Invitation{
		Link:      link,
		ExpiresAt: time.Unix(payload.Expires, 0).Format(time.RFC3339),
	}
}

func ParseInvite(link string) (InvitePayload, error) {
	var payload InvitePayload
	u, err := url.Parse(strings.TrimSpace(link))
	if err != nil || u.Scheme != "session-atlas" || u.Host != "pair" {
		return payload, errors.New("请粘贴由另一台设备生成的配对链接")
	}
	b, err := base64.RawURLEncoding.DecodeString(u.Query().Get("data"))
	if err != nil || len(b) > 16384 {
		return payload, errors.New("配对链接无效")
	}
	if err = json.Unmarshal(b, &payload); err != nil {
		return payload, err
	}
	if len(payload.Token) < 32 || len(payload.Pin) != 64 || len(payload.Endpoints) == 0 || len(payload.Endpoints) > 32 {
		return payload, errors.New("配对链接缺少必要信息")
	}
	if time.Now().Unix() > payload.Expires {
		return payload, errors.New("配对链接已过期，请在另一台设备重新生成")
	}
	for _, endpoint := range payload.Endpoints {
		ep, err := url.Parse(endpoint)
		if err != nil || ep.Scheme != "https" || ep.Path != "/pair" {
			return payload, errors.New("配对地址无效")
		}
		ip := net.ParseIP(ep.Hostname())
		if ip == nil || !isAllowedLANIP(ip) {
			return payload, errors.New("配对仅支持局域网或组网地址")
		}
	}
	return payload, nil
}

// probeEndpoint performs the one-shot POST /pair exchange against a single
// endpoint with a short timeout. It returns the parsed peer on success.
func probeEndpoint(client *http.Client, endpoint, token string, body []byte) (PeerRequest, error) {
	req, err := http.NewRequest("POST", endpoint, bytes.NewReader(body))
	if err != nil {
		return PeerRequest{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return PeerRequest{}, err
	}
	if res.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		_ = res.Body.Close()
		return PeerRequest{}, fmt.Errorf("HTTP %d：%s", res.StatusCode, strings.TrimSpace(string(b)))
	}
	var peer PeerRequest
	err = json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(&peer)
	_ = res.Body.Close()
	if err != nil {
		return PeerRequest{}, err
	}
	return peer, nil
}

// Join connects to the inviting device. Endpoints are probed concurrently
// with short timeouts so an unreachable virtual adapter (WSL/Docker/Hyper-V)
// can no longer stall the whole pairing, and only the fastest reachable
// endpoint consumes the one-shot token.
func Join(link string, own PeerRequest) (PeerRequest, error) {
	payload, err := ParseInvite(link)
	if err != nil {
		return PeerRequest{}, err
	}
	pin, err := hex.DecodeString(payload.Pin)
	if err != nil {
		return PeerRequest{}, errors.New("配对指纹无效")
	}
	transport := &http.Transport{
		Proxy: nil,
		TLSClientConfig: &tls.Config{
			MinVersion:         tls.VersionTLS12,
			InsecureSkipVerify: true,
			VerifyConnection: func(cs tls.ConnectionState) error {
				if len(cs.PeerCertificates) == 0 {
					return errors.New("缺少设备证书")
				}
				hash := sha256.Sum256(cs.PeerCertificates[0].Raw)
				if subtle.ConstantTimeCompare(hash[:], pin) != 1 {
					return errors.New("设备证书与配对链接不匹配")
				}
				return nil
			},
		},
	}
	defer transport.CloseIdleConnections()
	// 8s per request was tuned for a serial loop; concurrent probing needs a
	// much shorter cap so dead endpoints fail fast while a reachable one wins.
	probeClient := &http.Client{
		Transport: transport,
		Timeout:   3 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errors.New("不允许配对重定向")
		},
	}
	body, _ := json.Marshal(own)

	type result struct {
		peer    PeerRequest
		err     error
		latency time.Duration
	}
	results := make(chan result, len(payload.Endpoints))
	start := time.Now()
	for _, endpoint := range payload.Endpoints {
		go func(endpoint string) {
			t0 := time.Now()
			peer, err := probeEndpoint(probeClient, endpoint, payload.Token, body)
			results <- result{peer: peer, err: err, latency: time.Since(t0)}
		}(endpoint)
	}

	// Collect exactly one result per endpoint; the first success wins, but
	// failures keep arriving and every goroutine must send before we return.
	var (
		first     PeerRequest
		succeeded bool
		failures  []string
	)
	for i := 0; i < len(payload.Endpoints); i++ {
		res := <-results
		if res.err == nil && !succeeded {
			succeeded = true
			first = res.peer
		} else if res.err != nil {
			msg := res.err.Error()
			if len(msg) > 120 {
				msg = msg[:120]
			}
			failures = append(failures, msg)
			if len(failures) >= 4 {
				failures[3] = "……"
			}
		}
	}
	if succeeded {
		return first, nil
	}
	summary := ""
	if len(failures) > 0 {
		summary = "（" + strings.Join(failures[:min(len(failures), 4)], "；") + "）"
	}
	return PeerRequest{}, fmt.Errorf("无法连接另一台设备，请确认两台软件均在运行且处于同一局域网或组网%s [耗时 %s]", summary, time.Since(start).Round(time.Millisecond))
}
