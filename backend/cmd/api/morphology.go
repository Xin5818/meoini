package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

var finnishWord = regexp.MustCompile("^[\\p{Latin}]+(?:-[\\p{Latin}]+)*$")
var lemmaTag = regexp.MustCompile("\\[WORD_ID=([^\\]]+)\\]")
var morphologySlots = make(chan struct{}, 2)

func finnishMorphology(w http.ResponseWriter, r *http.Request) {
	if origin := os.Getenv("MEOINI_MORPHOLOGY_ORIGIN"); origin != "" && r.Header.Get("Origin") == origin {
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Add("Vary", "Origin")
	}
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	word := r.URL.Query().Get("word")
	if utf8.RuneCountInString(word) > 64 || !finnishWord.MatchString(word) {
		http.Error(w, "Invalid Finnish word", http.StatusBadRequest)
		return
	}
	model := os.Getenv("MEOINI_OMORFI_MODEL")
	if model == "" {
		http.Error(w, "Morphology model is unavailable", http.StatusServiceUnavailable)
		return
	}
	select {
	case morphologySlots <- struct{}{}:
		defer func() { <-morphologySlots }()
	default:
		http.Error(w, "Morphology service is busy", http.StatusTooManyRequests)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "hfst-lookup", "-q", model)
	cmd.Stdin = strings.NewReader(word + "\n")
	output, err := cmd.Output()
	if err != nil {
		http.Error(w, "Morphology lookup failed", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(struct {
		Lemma      string   `json:"lemma,omitempty"`
		Components []string `json:"components,omitempty"`
	}{Lemma: unambiguousLemma(string(output), word), Components: unambiguousCompound(string(output), word)})
}

func unambiguousLemma(output, word string) string {
	lemma := ""
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Split(line, "\t")
		if len(fields) < 3 || fields[0] != word {
			continue
		}
		tags := lemmaTag.FindAllStringSubmatch(fields[1], -1)
		if len(tags) == 0 {
			continue
		}
		if len(tags) != 1 || !finnishWord.MatchString(tags[0][1]) {
			return ""
		}
		candidate := tags[0][1]
		if lemma != "" && lemma != candidate {
			return ""
		}
		lemma = candidate
	}
	if strings.EqualFold(lemma, word) {
		return ""
	}
	return lemma
}

// Only return one unambiguous decomposition. Whole-word analyses may coexist.
func unambiguousCompound(output, word string) []string {
	var result []string
	key := ""
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Split(line, "\t")
		if len(fields) < 3 || fields[0] != word || strings.Contains(fields[2], "inf") {
			continue
		}
		analysis := fields[1]
		if !strings.Contains(analysis, "[BOUNDARY=COMPOUND]") || strings.Contains(analysis, "[BLACKLIST=") {
			continue
		}
		tags := lemmaTag.FindAllStringSubmatch(analysis, -1)
		if len(tags) < 2 || len(tags) > 4 || strings.Count(analysis, "[BOUNDARY=COMPOUND]") != len(tags)-1 {
			continue
		}
		parts := make([]string, 0, len(tags))
		valid := true
		for _, tag := range tags {
			if !finnishWord.MatchString(tag[1]) {
				valid = false
				break
			}
			parts = append(parts, tag[1])
		}
		if !valid {
			continue
		}
		candidate := strings.Join(parts, "\x00")
		if key != "" && key != candidate {
			return nil
		}
		key = candidate
		result = parts
	}
	return result
}
