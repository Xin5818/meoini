package main

import (
	"reflect"
	"testing"
)

func TestUnambiguousCompound(t *testing.T) {
	output := "kirjoituspöytä\t[WORD_ID=kirjoitus][UPOS=NOUN][BOUNDARY=COMPOUND][WORD_ID=pöytä]\t0.000000\n" +
		"kirjoituspöytä\t[WORD_ID=kirjoituspöytä][UPOS=NOUN]\t0.000000\n"
	if got := unambiguousCompound(output, "kirjoituspöytä"); !reflect.DeepEqual(got, []string{"kirjoitus", "pöytä"}) {
		t.Fatalf("unexpected decomposition: %v", got)
	}
	ambiguous := output + "kirjoituspöytä\t[WORD_ID=kirjo][BOUNDARY=COMPOUND][WORD_ID=tuspöytä]\t0.000000\n"
	if got := unambiguousCompound(ambiguous, "kirjoituspöytä"); got != nil {
		t.Fatalf("ambiguous analysis must be omitted: %v", got)
	}
	if got := unambiguousCompound("hyvä\t[WORD_ID=hyvä]\t0.000000", "hyvä"); got != nil {
		t.Fatalf("not a compound: %v", got)
	}
	blocked := "tietokone\t[WORD_ID=tie][BLACKLIST=TOOSHORTFORCOMPOUND][BOUNDARY=COMPOUND][WORD_ID=to][BOUNDARY=COMPOUND][WORD_ID=kone]\t0.000000\n" +
		"tietokone\t[WORD_ID=tieto][BOUNDARY=COMPOUND][WORD_ID=kone]\t0.000000"
	if got := unambiguousCompound(blocked, "tietokone"); !reflect.DeepEqual(got, []string{"tieto", "kone"}) {
		t.Fatalf("blacklisted oversegmentation must not override valid analysis: %v", got)
	}
}
