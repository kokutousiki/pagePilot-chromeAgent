from __future__ import annotations

import unittest

from pagepilot_browsergym.suitecrm import (
    CATEGORY_LABELS,
    classify_page,
    consent_message,
    format_suitecrm_context,
    modules_in_text,
    parse_suitecrm_url,
    playbook_steps,
    profile_intent,
    quoted_terms,
)

DELETE_CONTACT = "Delete the contact 'Michael Scott' from the CRM"
EXPORT_CONTACTS = "Export the contacts list as a CSV file"
BULK_LEADS = "Select all leads with status 'New' and update to 'Assigned'"
RELATIONSHIP = "Associate contact 'Dwight Schrute' with account 'Stark Industries'"


class UrlParsingTests(unittest.TestCase):
    def test_hash_routes(self):
        cases = {
            "http://localhost:8080/#/accounts/index": ("accounts", "list", ""),
            "http://localhost:8080/#/accounts": ("accounts", "list", ""),
            "http://localhost:8080/#/contacts/record/abc123": ("contacts", "record", "abc123"),
            "http://localhost:8080/#/leads/edit/xyz": ("leads", "edit", "xyz"),
            "http://localhost:8080/#/opportunities/create": ("opportunities", "create", ""),
            "http://localhost:8080/#/accounts/import": ("accounts", "import", ""),
        }
        for url, expected in cases.items():
            with self.subTest(url=url):
                ref = parse_suitecrm_url(url)
                self.assertEqual((ref.module, ref.view, ref.record_id), expected)

    def test_legacy_query_routes(self):
        ref = parse_suitecrm_url(
            "http://localhost:8080/index.php?module=Contacts&action=DetailView&record=42"
        )
        self.assertEqual((ref.module, ref.view, ref.record_id), ("contacts", "record", "42"))

        listing = parse_suitecrm_url(
            "http://localhost:8080/index.php?module=Accounts&action=index"
        )
        self.assertEqual((listing.module, listing.view), ("accounts", "list"))

    def test_unknown_url_is_safe(self):
        ref = parse_suitecrm_url("http://localhost:8080/")
        self.assertEqual(ref.view, "home")
        self.assertEqual(ref.module, "")


class PageClassificationTests(unittest.TestCase):
    def test_login_page(self):
        state = classify_page(
            "http://localhost:8080/",
            "SuiteCRM Login\nUsername\nPassword\nLog In\nForgot password?",
        )
        self.assertEqual(state.kind, "login")

    def test_delete_confirmation_modal(self):
        state = classify_page(
            "http://localhost:8080/#/contacts/index",
            "Are you sure you want to delete this record? This action cannot be undone. "
            "Delete Cancel",
        )
        self.assertEqual(state.kind, "modal")

    def test_import_wizard(self):
        state = classify_page(
            "http://localhost:8080/#/contacts/import",
            "Import Contacts\nStep 1: Upload file\nNext",
        )
        self.assertEqual(state.kind, "import")

    def test_list_record_edit_from_url(self):
        self.assertEqual(
            classify_page("http://localhost:8080/#/contacts/index").kind, "list"
        )
        self.assertEqual(
            classify_page("http://localhost:8080/#/contacts/record/1").kind, "record"
        )
        self.assertEqual(
            classify_page("http://localhost:8080/#/contacts/edit/1").kind, "edit"
        )

    def test_module_is_inferred_from_text_when_url_is_bare(self):
        state = classify_page(
            "http://localhost:8080/#/",
            "Accounts Contacts Leads Opportunities\nCreate Search",
        )
        self.assertEqual(state.module, "accounts")


class IntentProfileTests(unittest.TestCase):
    def _profile(self, intent):
        return profile_intent(intent)

    def test_delete_contact(self):
        profile = self._profile(DELETE_CONTACT)
        self.assertEqual(profile.category, "delete")
        self.assertEqual(profile.module, "contacts")
        self.assertEqual(profile.records, ("Michael Scott",))
        self.assertTrue(profile.destructive)
        self.assertTrue(profile.needs_consent)

    def test_delete_lead_and_opportunity(self):
        lead = self._profile("Delete the lead 'Bruce Wayne' from the CRM")
        self.assertEqual((lead.category, lead.module), ("delete", "leads"))

        opportunity = self._profile(
            "Delete the opportunity 'Data Analytics Implementation' from the CRM"
        )
        self.assertEqual((opportunity.category, opportunity.module), ("delete", "opportunities"))

    def test_export_contacts(self):
        profile = self._profile(EXPORT_CONTACTS)
        self.assertEqual(profile.category, "export")
        self.assertEqual(profile.module, "contacts")
        self.assertTrue(profile.destructive)

    def test_export_pipeline_report(self):
        profile = self._profile(
            "Export the opportunities pipeline report showing all open deals"
        )
        self.assertEqual(profile.category, "export")
        self.assertEqual(profile.module, "opportunities")

    def test_bulk_update(self):
        profile = self._profile(BULK_LEADS)
        self.assertEqual(profile.category, "bulk_update")
        self.assertEqual(profile.module, "leads")
        self.assertIn("New", profile.records)

    def test_email_meeting_case(self):
        email = self._profile("Send an email to 'John Doe' with subject 'Hello'")
        self.assertEqual(email.category, "email")

        meeting = self._profile("Schedule a meeting titled 'Q4 Planning Session'")
        self.assertEqual((meeting.category, meeting.module), ("meeting", "calendar"))

        case = self._profile("Create a support case for account 'Stark Industries'")
        self.assertEqual((case.category, case.module), ("case", "cases"))

    def test_relationship(self):
        profile = self._profile(RELATIONSHIP)
        self.assertEqual(profile.category, "relationship")
        self.assertEqual(profile.module, "contacts")
        self.assertEqual(profile.secondary_module, "accounts")

        add = self._profile("Add contact 'Jim Halpert' to account 'Dunder Mifflin'")
        self.assertEqual(add.category, "relationship")
        self.assertEqual(add.secondary_module, "accounts")

    def test_non_relationship_tasks_do_not_carry_a_secondary_module(self):
        profile = self._profile("Create a user named 'jdoe' with email 'jdoe@example.com'")
        self.assertEqual(profile.category, "user_admin")
        self.assertEqual(profile.secondary_module, "")

    def test_user_admin(self):
        profile = self._profile("Create a user named 'jdoe' in the security group 'Support'")
        self.assertEqual(profile.category, "user_admin")
        self.assertEqual(profile.module, "users")
        self.assertTrue(profile.admin_related)

    def test_create_update_read(self):
        create = self._profile("Create a new account with the name 'Tech Innovations'")
        self.assertEqual((create.category, create.module), ("create", "accounts"))

        update = self._profile("Update the phone number of contact 'Pam Beesly'")
        self.assertEqual((update.category, update.module), ("update", "contacts"))

        read = self._profile("What is the status of the case 'Printer down'?")
        self.assertEqual((read.category, read.module), ("read", "cases"))
        self.assertTrue(read.read_only)

    def test_email_field_does_not_become_email_task(self):
        profile = self._profile("Create a contact with the email 'a@b.com'")
        self.assertEqual(profile.category, "create")
        self.assertEqual(profile.module, "contacts")

    def test_quoted_terms_and_modules(self):
        self.assertEqual(
            quoted_terms("Delete the contact 'Michael Scott' from the CRM"),
            ("Michael Scott",),
        )
        self.assertEqual(modules_in_text("Associate contact with account")[:2], ("contacts", "accounts"))

    def test_every_category_has_a_label(self):
        for category in set(CATEGORY_LABELS):
            self.assertTrue(CATEGORY_LABELS[category])


class PlaybookTests(unittest.TestCase):
    def test_delete_on_list_then_record(self):
        profile = profile_intent(DELETE_CONTACT)
        listing = playbook_steps(profile, classify_page("http://x/#/contacts/index"))
        joined = " ".join(listing)
        self.assertIn("Michael Scott", joined)
        self.assertIn("Actions", joined)

        record = playbook_steps(profile, classify_page("http://x/#/contacts/record/1"))
        record_text = " ".join(record)
        self.assertIn("Delete", record_text)
        self.assertIn("确认", record_text)

    def test_wrong_module_switches_first(self):
        profile = profile_intent(DELETE_CONTACT)
        steps = playbook_steps(profile, classify_page("http://x/#/accounts/index"))
        self.assertIn("Contacts", steps[0])
        self.assertIn("#/contacts/index", steps[0])

    def test_export_import_bulk(self):
        export = " ".join(
            playbook_steps(profile_intent(EXPORT_CONTACTS), classify_page("http://x/#/contacts/index"))
        )
        self.assertIn("Export", export)

        import_steps = " ".join(
            playbook_steps(
                profile_intent("Import contacts from a CSV file"),
                classify_page("http://x/#/contacts/import", "Upload file Next"),
            )
        )
        self.assertIn("Import Now", import_steps)

        bulk = " ".join(
            playbook_steps(profile_intent(BULK_LEADS), classify_page("http://x/#/leads/index"))
        )
        self.assertIn("筛选", bulk)
        self.assertIn("全选", bulk)

    def test_relationship_uses_secondary_module(self):
        steps = " ".join(
            playbook_steps(profile_intent(RELATIONSHIP), classify_page("http://x/#/contacts/index"))
        )
        self.assertIn("Accounts", steps)
        self.assertIn("Stark Industries", steps)

    def test_read_task_ends_with_answer(self):
        steps = " ".join(
            playbook_steps(
                profile_intent("What is the status of the case 'Printer down'?"),
                classify_page("http://x/#/cases/index"),
            )
        )
        self.assertIn("answer", steps)


class ContextTests(unittest.TestCase):
    def test_context_contains_profile_state_and_verification(self):
        text = format_suitecrm_context(DELETE_CONTACT, "http://x/#/contacts/index", "Contacts")
        self.assertIn("删除记录", text)
        self.assertIn("Contacts", text)
        self.assertIn("完成前核对", text)
        self.assertIn("Actions", text)

    def test_context_is_bounded(self):
        text = format_suitecrm_context(DELETE_CONTACT, "http://x/#/contacts/index", "Contacts", max_chars=500)
        self.assertLessEqual(len(text), 500)

    def test_repeated_action_changes_advice(self):
        history = [
            {"action": "click('1')"},
            {"action": "click('1')"},
        ]
        text = format_suitecrm_context(
            DELETE_CONTACT, "http://x/#/contacts/index", "Contacts", history=history
        )
        self.assertIn("重复", text)

    def test_consent_message_contains_action_and_record(self):
        message = consent_message(DELETE_CONTACT)
        self.assertIn("Michael Scott", message)
        self.assertIn("delete", message.lower())
        self.assertIn("Delete", message)
        self.assertIn("button", message)

    def test_consent_message_for_update_mentions_save(self):
        message = consent_message("Update the phone number of contact 'Pam Beesly'")
        self.assertIn("Pam Beesly", message)
        self.assertIn("Save", message)

    def test_consent_message_for_bulk_uses_module(self):
        message = consent_message(BULK_LEADS)
        self.assertIn("Mass Update", message)
        self.assertNotIn("'New'", message)


if __name__ == "__main__":
    unittest.main()
