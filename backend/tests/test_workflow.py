import unittest
from copy import deepcopy

from app.schemas import CriterionDraft
from app.workflow import Action, revise


def item(status="Needs review"):
    return {"source": "Show the catalog.", "text": "Show the catalog.",
            "category": "Functional", "status": status}


def apply(revision, kind, **kwargs):
    proposal = CriterionDraft(text="Opening the catalog lists products.") if kind == "confirm" else None
    return revise(revision, Action(version=1, index=0, kind=kind, **kwargs), "reviewer", proposal)


class Workflow(unittest.TestCase):
    def setUp(self):
        self.start = {"items": [item()], "questions": []}

    def test_named_approval_and_invalidation(self):
        with self.assertRaises(ValueError):
            apply(self.start, "approve")
        proposed = apply(self.start, "confirm")
        self.assertEqual(proposed["items"][0]["criterion"]["status"], "Proposed")
        rejected = apply(proposed, "reject")
        with self.assertRaises(ValueError):
            apply(rejected, "approve")
        amended = apply(rejected, "propose", text="Display all three items.")
        approved = apply(amended, "approve")
        self.assertEqual(approved["actor"], "reviewer")
        self.assertIn("Approved", approved["after"])
        self.assertIn("Proposed", approved["before"])
        self.assertTrue(approved["time"])
        changed = apply(approved, "edit", text="Show only available products.")
        self.assertNotIn("criterion", changed["items"][0])
        self.assertEqual(approved["items"][0]["criterion"]["status"], "Approved")
        self.assertNotIn("criterion", self.start["items"][0])

    def test_only_explicit_action_accepts_suggestions_or_reopens_scope(self):
        self.start["items"] = [dict(item("Unmentioned"), source="")]
        edited = apply(self.start, "edit", text="Add products.")
        self.assertEqual(edited["items"][0]["status"], "Unmentioned")
        excluded = apply(edited, "exclude")
        with self.assertRaises(ValueError):
            apply(excluded, "confirm")
        changed = apply(excluded, "edit", text="Add up to five products.")
        self.assertEqual(changed["items"][0]["status"], "Needs review")

    def test_conditional_questions_gate_decisions(self):
        self.start["questions"] = [dict(item=0, type="Missing", prompt="Deadline?", followUp="When?")]
        yes = apply(self.start, "answer", text=" Yes ")
        self.assertEqual(yes["questions"][1]["prompt"], "When?")
        with self.assertRaises(ValueError):
            apply(yes, "answer", text="Yes")
        with self.assertRaises(ValueError):
            apply(yes, "confirm")
        self.assertEqual(len(apply(self.start, "answer", text="No")["questions"]), 1)
        with self.assertRaises(ValueError):
            apply(self.start, "answer", text="Maybe")

    def test_conflict_resolution_preserves_sources_and_outstanding_questions(self):
        self.start["items"] = [item("Conflicting"), item("Conflicting")]
        self.start["questions"] = [
            dict(item=0, related=1, prompt="Which date?", type="Conflict"),
            dict(item=0, prompt="How fast?", type="Ambiguous"),
        ]
        original = deepcopy(self.start)
        result = apply(self.start, "answer", text="May 9")
        self.assertEqual(self.start, original)
        self.assertEqual([row["status"] for row in result["items"]], ["Ambiguous", "Needs review"])
        for row in result["items"]:
            self.assertIn("May 9", row["text"])
            self.assertEqual(row["source"], "Show the catalog.")

    def test_confirm_requires_a_generated_proposal(self):
        with self.assertRaises(ValueError):
            revise(self.start, Action(index=0, version=1, kind="confirm"), "reviewer")

    def test_invalid_decisions(self):
        for fields in (dict(kind="approve", text="replace"), dict(kind="answer", text=" "),
                       dict(kind="propose"), dict(kind="confirm", actor="somebody")):
            with self.assertRaises(ValueError):
                Action(index=0, version=1, **fields)
        with self.assertRaises(ValueError):
            revise(self.start, Action(index=0, version=1, kind="confirm"), " ")

    def test_accept_all_answers_skips_open_and_flagged_in_one_revision(self):
        self.start["questions"] = [
            dict(item=0, type="Missing", prompt="Q1", answer="A1"),
            dict(item=0, type="Missing", prompt="Q2", answer="A2",
                 assessment={"result": "Valid", "reason": "Clear.", "version": 1}),
            dict(item=0, type="Missing", prompt="Q3", answer="Fast",
                 assessment={"result": "Ambiguous", "reason": "Vague.", "version": 1}),
            dict(item=0, type="Missing", prompt="Q4"),
            dict(item=0, type="Missing", prompt="Q5", answer="A5",
                 acceptedBy="earlier", acceptedVersion=1),
        ]
        result = revise(self.start, Action(version=1, kind="acceptAllAnswers"), "reviewer")
        self.assertEqual(result["change"], "Accepted 2 answers")
        self.assertEqual(result["questions"][0]["acceptedBy"], "reviewer")
        self.assertEqual(result["questions"][1]["acceptedBy"], "reviewer")
        self.assertNotIn("acceptedBy", result["questions"][2])
        self.assertNotIn("acceptedBy", result["questions"][3])
        self.assertEqual(result["questions"][4]["acceptedBy"], "earlier")
        with self.assertRaises(ValueError):
            revise(result, Action(version=2, kind="acceptAllAnswers"), "reviewer")

    def test_confirm_all_confirms_only_unblocked_needs_review_items(self):
        self.start["items"] = [
            item("Needs review"),
            item("Needs review"),
            item("Excluded"),
            dict(item("Unmentioned"), source=""),
            dict(item("Assumed"), source=""),
            item("Confirmed"),
            item("Needs review"),
        ]
        self.start["questions"] = [dict(item=6, type="Missing", prompt="Still open?")]
        proposals = {
            0: CriterionDraft(text="Criterion 0"),
            1: CriterionDraft(text="Criterion 1"),
        }
        result = revise(self.start, Action(version=1, kind="confirmAll"), "reviewer", proposals=proposals)
        self.assertEqual(result["change"], "Confirmed 2 requirements")
        self.assertEqual(result["items"][0]["status"], "Confirmed")
        self.assertEqual(result["items"][0]["criterion"], {"status": "Proposed", "text": "Criterion 0"})
        self.assertEqual(result["items"][1]["status"], "Confirmed")
        self.assertEqual(result["items"][2]["status"], "Excluded")
        self.assertEqual(result["items"][3]["status"], "Unmentioned")
        self.assertEqual(result["items"][4]["status"], "Assumed")
        self.assertEqual(result["items"][6]["status"], "Needs review")
        with self.assertRaises(ValueError):
            revise(result, Action(version=2, kind="confirmAll"), "reviewer", proposals={})
