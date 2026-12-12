"""maplib: the shared map note and picture helpers."""

import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

from maplib import VaultNote, documents_folder, is_map  # noqa: E402


def doc(rel, kind):
    return VaultNote(rel, {"type": "document", "doc_type": kind}, "")


def test_documents_folder_reads_doc_type_as_is_map_does():
    notes = [doc("Handouts/Quay.md", "Map"), doc("Handouts/Mill.md", " MAP "),
             doc("Documents/Letter.md", "letter")]
    assert all(is_map(n) for n in notes[:2])
    assert documents_folder(notes) == "Handouts/"


def test_a_path_link_prefers_the_exact_path_to_a_suffix():
    from maplib import resolve_note_link
    loc = [VaultNote("Places/Quay.md", {}, ""),
           VaultNote("Old/Places/Quay.md", {}, "")]
    assert [n.rel for n in resolve_note_link("Places/Quay", loc)] == \
        ["Places/Quay.md"]
    assert len(resolve_note_link("aces/Quay", loc)) == 0
