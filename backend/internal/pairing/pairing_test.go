package pairing

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"math/big"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"sessionatlas/internal/config"
)

func candidate(t *testing.T, name string, flags net.Flags, raw string) ipCandidate {
	t.Helper()
	ip := net.ParseIP(raw)
	if ip == nil {
		t.Fatalf("invalid test IP %q", raw)
	}
	entry, ok := makeIPCandidate(name, flags, ip)
	if !ok {
		t.Fatalf("candidate rejected for %s %s", name, raw)
	}
	return entry
}

func TestPrivateIPSortingPrefersPhysicalLAN(t *testing.T) {
	entries := []ipCandidate{
		candidate(t, "awdl0", net.FlagUp|net.FlagBroadcast, "169.254.10.1"),
		candidate(t, "utun4", net.FlagUp|net.FlagPointToPoint, "10.8.0.2"),
		candidate(t, "bridge100", net.FlagUp|net.FlagBroadcast, "192.168.64.1"),
		candidate(t, "en1", net.FlagUp|net.FlagBroadcast, "10.0.0.8"),
		candidate(t, "en0", net.FlagUp|net.FlagBroadcast, "192.168.1.23"),
		candidate(t, "docker0", net.FlagUp|net.FlagBroadcast, "172.17.0.1"),
	}
	got := sortIPCandidates(entries)
	want := []string{
		"192.168.1.23", // physical en0, 192.168 LAN
		"10.0.0.8",     // physical en1, 10.x LAN
		"10.8.0.2",     // utun VPN (point-to-point) ahead of host bridges
		"192.168.64.1", // virtual bridge
		"172.17.0.1",   // docker
		"169.254.10.1", // link-local last
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
}

func TestPrivateIPSortingIsDeterministicForEqualRank(t *testing.T) {
	entries := []ipCandidate{
		candidate(t, "en1", net.FlagUp|net.FlagBroadcast, "192.168.1.30"),
		candidate(t, "en0", net.FlagUp|net.FlagBroadcast, "192.168.1.9"),
		candidate(t, "en2", net.FlagUp|net.FlagBroadcast, "192.168.1.20"),
	}
	first := sortIPCandidates(entries)
	second := sortIPCandidates(entries)
	if len(first) != 3 || first[0] != "192.168.1.9" || first[1] != "192.168.1.20" || first[2] != "192.168.1.30" {
		t.Fatalf("order = %v", first)
	}
	for i := range first {
		if first[i] != second[i] {
			t.Fatalf("non-deterministic order: %v vs %v", first, second)
		}
	}
}

func TestVirtualAdapterRanking(t *testing.T) {
	physical := interfaceRank("en0", net.FlagUp)
	linuxEth := interfaceRank("eth0", net.FlagUp)
	winEthernet := interfaceRank("Ethernet", net.FlagUp)
	winWifi := interfaceRank("Wi-Fi", net.FlagUp)
	tailscale := interfaceRank("tailscale0", net.FlagUp)
	wireguard := interfaceRank("wg0", net.FlagUp)
	zerotier := interfaceRank("zt0", net.FlagUp)
	utun := interfaceRank("utun3", net.FlagUp|net.FlagPointToPoint)
	bridge := interfaceRank("bridge100", net.FlagUp)
	docker := interfaceRank("docker0", net.FlagUp)
	vEthernet := interfaceRank("vEthernet (WSL)", net.FlagUp)
	if !(physical == 0 && linuxEth == 0 && winEthernet == 0 && winWifi == 0) {
		t.Fatalf("physical NICs must rank 0: en0=%d eth0=%d Ethernet=%d Wi-Fi=%d", physical, linuxEth, winEthernet, winWifi)
	}
	if !(tailscale == 1 && wireguard == 1 && zerotier == 1) {
		t.Fatalf("overlay tunnels must rank 1: tailscale=%d wg=%d zt=%d", tailscale, wireguard, zerotier)
	}
	if !(utun == 2 && bridge == 3 && docker == 3 && vEthernet == 3) {
		t.Fatalf("utun=%d bridge=%d docker=%d vEthernet=%d", utun, bridge, docker, vEthernet)
	}
	if !(physical < tailscale && tailscale < utun && utun < bridge) {
		t.Fatalf("ordering broken: physical=%d overlay=%d utun=%d bridge=%d", physical, tailscale, utun, bridge)
	}
}

func TestPrivateIPsFallbackOrLAN(t *testing.T) {
	ips := PrivateIPs()
	if len(ips) == 0 {
		t.Fatal("PrivateIPs must never return an empty list")
	}
	if len(ips) == 1 && ips[0] == "127.0.0.1" {
		return
	}
	for _, raw := range ips {
		ip := net.ParseIP(raw)
		if ip == nil || ip.To4() == nil {
			t.Fatalf("unexpected non-IPv4 address %q", raw)
		}
		if !isAllowedLANIP(ip) {
			t.Fatalf("unexpected disallowed address %q", raw)
		}
	}
}

/* ------------------------------------------------------------------ */
/* Tailscale / CGNAT overlay networks                                  */
/* ------------------------------------------------------------------ */

func TestTailscaleCandidateIncludedAndRanked(t *testing.T) {
	entries := []ipCandidate{
		candidate(t, "utun4", net.FlagUp|net.FlagPointToPoint, "100.123.248.76"), // Tailscale on macOS
		candidate(t, "tailscale0", net.FlagUp, "100.101.7.21"),                   // Tailscale on Linux/Windows
		candidate(t, "en0", net.FlagUp|net.FlagBroadcast, "192.168.1.23"),        // physical Wi-Fi
		candidate(t, "vEthernet (WSL)", net.FlagUp, "172.19.128.1"),              // WSL virtual bridge
		candidate(t, "docker0", net.FlagUp, "172.17.0.1"),                        // Docker
	}
	got := sortIPCandidates(entries)
	want := []string{
		"192.168.1.23", // physical LAN first
		"100.101.7.21", // tailscale* overlay (interface rank 1, CGNAT subnet rank 3)
		"100.123.248.76",
		"172.17.0.1",   // docker (rank ties broken by byte order)
		"172.19.128.1", // WSL bridge
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
}

func TestCGNATRangeBoundaries(t *testing.T) {
	for _, raw := range []string{"100.63.255.255", "100.128.0.0", "8.8.8.8", "100.0.0.1"} {
		if isAllowedLANIP(net.ParseIP(raw)) {
			t.Fatalf("%s must not be allowed (outside 100.64.0.0/10)", raw)
		}
	}
	for _, raw := range []string{"100.64.0.1", "100.127.255.254", "10.0.0.1", "192.168.0.1", "172.31.255.254", "172.32.0.1"} {
		if raw == "172.32.0.1" {
			continue
		}
		if !isAllowedLANIP(net.ParseIP(raw)) {
			t.Fatalf("%s must be allowed", raw)
		}
	}
}

func TestMakeIPCandidateRejectsPublicAndCGNATEdge(t *testing.T) {
	for _, raw := range []string{"100.63.0.1", "100.128.0.1", "1.2.3.4"} {
		if _, ok := makeIPCandidate("en0", net.FlagUp, net.ParseIP(raw)); ok {
			t.Fatalf("%s must be rejected as a candidate", raw)
		}
	}
	if _, ok := makeIPCandidate("utun9", net.FlagUp|net.FlagPointToPoint, net.ParseIP("100.100.1.1")); !ok {
		t.Fatal("100.100.1.1 (Tailscale range) must be accepted")
	}
}

func buildInviteLink(t *testing.T, endpoints []string, pin string) string {
	t.Helper()
	payload := InvitePayload{
		Endpoints: endpoints,
		Pin:       pin,
		Token:     config.RandomHex(24),
		Expires:   time.Now().Add(10 * time.Minute).Unix(),
	}
	b, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return "session-atlas://pair?data=" + base64.RawURLEncoding.EncodeToString(b)
}

func TestParseInviteAllowsCGNATAndRejectsPublic(t *testing.T) {
	pin := strings.Repeat("ab", 32) // 64 hex chars
	if _, err := ParseInvite(buildInviteLink(t, []string{"https://100.101.7.21:8443/pair"}, pin)); err != nil {
		t.Fatalf("Tailscale CGNAT endpoint must be accepted: %v", err)
	}
	if _, err := ParseInvite(buildInviteLink(t, []string{"https://192.168.1.23:8443/pair"}, pin)); err != nil {
		t.Fatalf("RFC1918 endpoint must be accepted: %v", err)
	}
	if _, err := ParseInvite(buildInviteLink(t, []string{"https://8.8.8.8:8443/pair"}, pin)); err == nil {
		t.Fatal("public endpoint must be rejected")
	}
	if _, err := ParseInvite(buildInviteLink(t, []string{"https://100.128.0.1:8443/pair"}, pin)); err == nil {
		t.Fatal("100.128.0.0 (outside /10) must be rejected")
	}
}

func TestParseInviteEndpointCap(t *testing.T) {
	pin := strings.Repeat("ab", 32)
	endpoints := make([]string, 32)
	for i := range endpoints {
		endpoints[i] = "https://10.0.0." + strconv.Itoa(i+1) + ":8443/pair"
	}
	if _, err := ParseInvite(buildInviteLink(t, endpoints, pin)); err != nil {
		t.Fatalf("32 endpoints must be accepted: %v", err)
	}
	endpoints = append(endpoints, "https://10.0.9.9:8443/pair")
	if _, err := ParseInvite(buildInviteLink(t, endpoints, pin)); err == nil {
		t.Fatal("33 endpoints must be rejected")
	}
}

/* ------------------------------------------------------------------ */
/* Join concurrent endpoint probing                                     */
/* ------------------------------------------------------------------ */

// startPairServer runs an HTTPS /pair handler on 127.0.0.1 with a fresh
// self-signed certificate and returns its endpoint URL plus the SHA-256 pin.
func startPairServer(t *testing.T, responseStatus int, responseBody string, delay time.Duration) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "pairing test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, &template, &template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert := tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
	pin := sha256.Sum256(der)

	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{cert},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	mux := http.NewServeMux()
	mux.HandleFunc("/pair", func(w http.ResponseWriter, r *http.Request) {
		if delay > 0 {
			time.Sleep(delay)
		}
		w.WriteHeader(responseStatus)
		_, _ = io.WriteString(w, responseBody)
	})
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 2 * time.Second}
	go func() { _ = server.Serve(listener) }()
	return "https://" + listener.Addr().String() + "/pair", hex.EncodeToString(pin[:])
}

// unreachableEndpoint returns an endpoint on a port with no listener.
func unreachableEndpoint(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	_ = listener.Close()
	return "https://" + addr + "/pair"
}

func TestJoinSkipsUnreachableEndpointsAndPairsFast(t *testing.T) {
	good, pin := startPairServer(t, 200, `{"device_id":"peer-1","name":"Peer","addresses":["tcp://127.0.0.1:22000"]}`, 0)
	peerBody := `{"device_id":"own","name":"Own","addresses":[]}`
	// Bad endpoints first: an unreachable port and a server whose certificate
	// pin does not match the invite, then the good endpoint.
	wrongPinServer, _ := startPairServer(t, 200, peerBody, 0)
	link := buildInviteLink(t, []string{
		unreachableEndpoint(t),
		wrongPinServer, // valid TLS but certificate pin mismatch
		good,
	}, pin)
	start := time.Now()
	peer, err := Join(link, PeerRequest{DeviceID: "own", Name: "Own"})
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("Join must reach the reachable endpoint: %v", err)
	}
	if peer.DeviceID != "peer-1" {
		t.Fatalf("unexpected peer %q", peer.DeviceID)
	}
	if elapsed > 5*time.Second {
		t.Fatalf("Join took %s; unreachable endpoints must not stall pairing", elapsed)
	}
}

func TestJoinSummarizesAllFailures(t *testing.T) {
	// Both endpoints dead; the error must summarize instead of stalling.
	payload := InvitePayload{
		Endpoints: []string{unreachableEndpoint(t), unreachableEndpoint(t)},
		Pin:       strings.Repeat("cd", 32),
		Token:     config.RandomHex(24),
		Expires:   time.Now().Add(10 * time.Minute).Unix(),
	}
	b, _ := json.Marshal(payload)
	link := "session-atlas://pair?data=" + base64.RawURLEncoding.EncodeToString(b)
	_, err := Join(link, PeerRequest{DeviceID: "own"})
	if err == nil {
		t.Fatal("Join must fail when every endpoint is unreachable")
	}
	if !strings.Contains(err.Error(), "无法连接另一台设备") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestJoinRejectsPinMismatch(t *testing.T) {
	server, _ := startPairServer(t, 200, `{"device_id":"peer-1"}`, 0)
	// Invite pin is all-zeros while the server certificate hashes differently.
	payload := InvitePayload{
		Endpoints: []string{server},
		Pin:       strings.Repeat("00", 32),
		Token:     config.RandomHex(24),
		Expires:   time.Now().Add(10 * time.Minute).Unix(),
	}
	b, _ := json.Marshal(payload)
	link := "session-atlas://pair?data=" + base64.RawURLEncoding.EncodeToString(b)
	_, err := Join(link, PeerRequest{DeviceID: "own"})
	if err == nil {
		t.Fatal("Join must reject a certificate pin mismatch")
	}
}
