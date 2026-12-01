Feature: FEAT-001 Task Management
  Staff keep a private task list that follows them across devices.
  Searches and status views are integrated acceptance with FEAT-002.

  @FEAT-001 @FAC-001
  Scenario: A failed company sign-in can be retried safely
    Given Avery is eligible for company sign-in and is signed out
    When the company sign-in service declines Avery's first attempt
    Then Avery sees an explanation and a way to retry, with no task data shown
    When Avery retries and completes company sign-in successfully
    Then Avery sees the private list containing "Prepare the launch brief"
    When Avery signs out
    Then the signed-out view returns and no task data is visible

  @FEAT-001 @FAC-001
  Scenario: Confirmed creates and edits follow the account across devices
    Given Avery is signed in on a laptop
    When Avery saves "Book the planning room" and signs in on a phone in a separate session
    Then the phone shows "Book the planning room" in Avery's list
    When Avery renames it to "Book the project room" on the laptop, saves, and reloads the list on the phone
    Then the phone shows "Book the project room" instead of "Book the planning room"

  @FEAT-001 @FAC-002
  Scenario: A title alone is enough to create a task
    Given Casey is signed in and has no tasks
    When Casey saves a new task with only the title "Draft the meeting agenda" and reloads the list
    Then the task appears as Active with Medium priority and no description or due date

  @FEAT-001 @FAC-002
  Scenario: A whitespace-only title is rejected without losing other entries
    Given Casey is signed in with no tasks and starts a new task
    When Casey submits a title containing only spaces, description "Bring the draft", due date 2024-02-29 and High priority
    Then no task is saved and the error identifies the title field
    And the description, due date and priority remain available for correction

  @FEAT-001 @FAC-002
  Scenario: An impossible date is rejected without losing other entries
    Given Casey is signed in with no tasks and starts a new task
    When Casey submits "Draft the meeting agenda" with description "Bring the draft", due date 2025-02-29 and High priority
    Then no task is saved and the error identifies the due date field
    And the title, description and priority remain available for correction

  @FEAT-001 @FAC-002
  Scenario: A direct create request rejects an unsupported priority
    Given Casey is signed in with no tasks in the approved test environment
    When an authorized check requests creation for Casey of "Draft the meeting agenda" with description "Bring the draft", due date 2024-02-29 and priority "Urgent"
    Then the response identifies priority as invalid and Casey's list remains empty

  @FEAT-001 @FAC-002
  Scenario: A priority error from a save leaves the browser draft intact
    Given Casey is signed in with no tasks and the next save will return a controlled priority field error without saving
    When Casey enters "Draft the meeting agenda" with description "Bring the draft", due date 2024-02-29 and High priority and attempts to save
    Then the editor shows an error at the priority field and does not show the task as saved
    And the title, description, due date and selected High priority remain available for correction

  @FEAT-001 @FAC-002
  Scenario: An edit can save a past due date and later clear optional fields
    Given Avery owns "Prepare the launch brief"
    When Avery saves the title "Review the launch brief", description "Check the final figures", Low priority and past due date 2024-02-29
    And reloads the list
    Then the existing task shows the new title, description, priority and due date
    When Avery clears the description and due date, saves, and reloads again
    Then the task still has the new title and Low priority but no description or due date

  @FEAT-001 @FAC-003
  Scenario: Completing and reopening moves a task between status views without changing its details
    Given Avery's Active task "Prepare the launch brief" has description "Summarize the risks", High priority and due date 2027-01-15
    And the search "launch" and High priority restriction both match it
    When Avery completes it from the Active view
    Then it is absent from Active results and appears in Completed results with the same search and priority restriction
    When Avery reopens it from the Completed view and reloads the list
    Then it is absent from Completed results and appears in Active results
    And its title, description, priority and due date are unchanged

  @FEAT-001 @FAC-004
  Scenario: Cancel keeps the task and confirmation removes it permanently
    Given Avery owns the Completed task "Archive the workshop notes"
    When Avery chooses to delete that task
    Then the confirmation names "Archive the workshop notes" and warns that deletion is permanent
    When Avery cancels and reloads the list
    Then the task is still present with unchanged details and status
    When Avery chooses Delete again and confirms
    Then the task disappears and remains absent after reloading the list
    And a subsequent search for "workshop" does not return it

  @FEAT-001 @FAC-005
  Scenario: A failed list load is not an empty list
    Given Avery has saved tasks and the first list load will fail
    When Avery opens the list
    Then a load error offers Retry instead of showing an empty list or no matches
    When Avery retries
    Then the saved list appears, including "Prepare the launch brief"

  @FEAT-001 @FAC-005
  Scenario: An unconfirmed create keeps the draft and retry saves one task
    Given Casey has no tasks and the first create attempt will fail before saving
    When Casey submits "Draft the meeting agenda" with description "Bring the draft", due date 2024-02-29 and High priority
    Then Casey is told the save could not be confirmed and all draft entries remain
    And no new task is shown as saved
    When Casey retries the original save and reloads the list
    Then exactly one "Draft the meeting agenda" appears with the submitted details

  @FEAT-001 @FAC-005
  Scenario: An unconfirmed edit keeps the draft and last confirmed values
    Given Avery owns "Prepare the launch brief" and the first edit attempt will fail before saving
    When Avery submits "Review the launch brief", description "Check the final figures", due date 2024-02-29 and Low priority
    Then Avery is told the save could not be confirmed and all draft entries remain
    And the previously saved task is not presented as changed
    When Avery retries the save and reloads the list
    Then "Review the launch brief" appears with the submitted details instead of "Prepare the launch brief"

  @FEAT-001 @FAC-005
  Scenario: Failed completion leaves the task Active until retry succeeds
    Given "Prepare the launch brief" is Active in Avery's list and the first completion attempt will fail before saving
    When Avery completes the task
    Then Avery sees a failure with a way to retry and the task is still Active
    When Avery retries and reloads the list
    Then "Prepare the launch brief" is Completed

  @FEAT-001 @FAC-005
  Scenario: Failed reopening leaves the task Completed until retry succeeds
    Given "Archive the workshop notes" is Completed in Avery's list and the first reopening attempt will fail before saving
    When Avery reopens the task
    Then Avery sees a failure with a way to retry and the task is still Completed
    When Avery retries and reloads the list
    Then "Archive the workshop notes" is Active

  @FEAT-001 @FAC-005
  Scenario: Failed deletion leaves the task present until retry succeeds
    Given Avery owns "Archive the workshop notes" and the first deletion attempt will fail before saving
    When Avery confirms deletion
    Then Avery sees a failure with a way to retry and the task is not presented as deleted
    When Avery retries and reloads the list
    Then "Archive the workshop notes" is absent

  @FEAT-001 @FAC-006
  Scenario: Separate company accounts see and find only their own tasks
    Given Avery and Blair are eligible company users signed in separately with distinct private tasks
    When both users open their unfiltered lists and search for the other account's task title
    Then Avery's unfiltered list contains "Prepare the launch brief" and "Archive the workshop notes" but not "Review the vendor quote"
    And Blair's unfiltered list contains "Review the vendor quote" but neither of Avery's tasks
    And neither search returns the other account's task or discloses its contents

  @FEAT-001 @FAC-006
  Scenario: Cross-account writes do not expose or change tasks
    Given an authorized rehearsal can reference Avery's and Blair's synthetic tasks from separate ordinary sessions
    When each account submits direct requests to edit, change status and delete the other account's tasks
    Then those write requests are denied without disclosing contents or confirming whether the tasks exist
    And each owner reloads their own list and sees the same tasks with all saved values and statuses unchanged

  @FEAT-001 @FAC-006
  Scenario: Signed-out requests and writes without valid request protection are denied
    Given Avery's saved tasks are available for an authorized rehearsal
    When task reads and writes are requested without a signed-in session
    And writes are submitted using Avery's session without valid cross-site request protection
    Then all those requests are denied without task contents in the responses
    And a valid read by Avery confirms the list and all saved values are unchanged

  @FEAT-001 @FAC-006
  Scenario: Authorized offboarding revokes existing and fresh access
    Given Drew is eligible, has a saved task and has an existing session in the approved test environment
    When an ordinary signed-in account requests offboarding for Drew
    Then the request is denied and Drew's session still works
    When an authorized IT operator requests offboarding for Drew
    Then the operation reports success and produces restricted revocation evidence
    And Drew's existing session cannot read or change tasks and fresh company sign-in does not restore access
    And Avery's authorized task access still works

  @FEAT-001 @FAC-006
  Scenario: Retention and isolated restore do not bring back deleted tasks or revoked access
    Given the data owner approved a retention and restore rehearsal in isolation
    And a backup predates Avery's deletion of "Archive the workshop notes" and Drew's revocation
    And Drew's retained task data is eligible for purge under the approved policy
    When authorized operators run retention processing and restore the backup in isolation
    Then restricted evidence shows the eligible data was purged and Avery's retained task was unaffected
    And the restore stays inaccessible to users until ownership, deletion and revocation reconciliation is verified
    When authorized operators verify the reconciled restore
    Then Avery can read "Prepare the launch brief" but "Archive the workshop notes" and the purged data are absent
    And Blair still cannot read Avery's tasks and Drew's access remains revoked
    And the live service and data remain unchanged

  @FEAT-001 @FAC-007
  Scenario: The task journey fits agreed desktop and mobile viewports
    Given Avery is signed in at each agreed desktop and mobile browser size in turn
    When Avery creates "Plan the team check-in", edits it, finds it by title and status, completes it, reopens it and confirms deletion
    Then the list, form, action controls and confirmation remain usable without clipping or horizontal page scrolling
    And validation messages remain readable when a required entry is missing

  @FEAT-001 @FAC-007
  Scenario: A desktop keyboard and screen reader user can manage a task and keep track of focus
    Given Avery is signed in at an agreed desktop size and uses only the keyboard with a screen reader
    When Avery opens the new task form and moves forward and backward through its controls
    Then focus is visible, starts predictably inside the dialog and stays within it while open
    And each form field has a label that identifies it
    When Avery submits without a title
    Then the title error is announced and Avery can reach and correct the field
    When Avery saves "Plan the team check-in", edits it, finds it by title and status, completes it and reopens it using the keyboard
    Then those actions succeed with visible focus throughout
    When Avery opens the delete confirmation and dismisses it with Escape
    Then the task remains and focus returns to the control that opened the confirmation
    When Avery reopens the confirmation and confirms deletion using the keyboard
    Then the task disappears and focus moves to a remaining usable control
