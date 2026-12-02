Feature: FEAT-002 Search & Filter
  Staff can narrow their own task list without losing their place or seeing anyone else's work.

  @FEAT-002 @FAC-001
  Scenario: Search starts unrestricted and matches titles regardless of case
    Given Avery owns Update Report, Draft Report, Archive Report and Reconcile Invoices
    And only the description of Reconcile Invoices mentions "port"
    When Avery opens the workspace
    Then the title search is blank, all statuses and priorities are included, and all four tasks are shown
    When Avery searches for "port"
    Then only Update Report, Draft Report and Archive Report are shown
    When Avery changes the search to "PORT"
    Then the same three tasks are shown and Reconcile Invoices is still absent

  @FEAT-002 @FAC-001
  Scenario: Removing one restriction leaves the other two in place
    Given Avery has searched for "report" and chosen Completed and High
    Then only Update Report is shown, not Draft Report or Archive Report
    When Avery clears only the title search
    Then Completed and High remain selected and Update Report and Reconcile Invoices are shown
    When Avery restores "report" and clears only the status
    Then "report" and High remain selected and Update Report and Draft Report are shown
    When Avery restores Completed and clears only the priority
    Then "report" and Completed remain selected and Update Report and Archive Report are shown
    When Avery restores High and chooses Clear all
    Then the title search is blank, all statuses and priorities are included, and all four tasks are shown

  @FEAT-002 @FAC-002
  Scenario: An empty workspace offers to create a task
    Given Casey has no tasks
    When Casey opens the workspace
    Then the list says "No tasks yet" and offers "Create task"

  @FEAT-002 @FAC-002
  Scenario: An unmatched search can be cleared without leaving the workspace
    Given Avery has four tasks
    When Avery searches for "travel agenda"
    Then the list says "No matching tasks", not "No tasks yet"
    When Avery clears the search from the workspace
    Then all four tasks are shown without leaving the workspace

  @FEAT-002 @FAC-002
  Scenario: Retry loading preserves the current criteria
    Given Avery is viewing the task list
    And the next search for "report" with Completed and High will temporarily fail
    When Avery searches with those restrictions
    Then the workspace displays a load error and offers Retry loading instead of either empty state
    When Avery chooses Retry loading
    Then "report", Completed and High remain selected and only Update Report is shown

  @FEAT-002 @FAC-003
  Scenario: Matching tasks and counts belong only to the signed-in account
    Given Avery owns Update Report and Blair owns Board Report, both Completed and High
    When each searches their own workspace for "report" with Completed and High
    Then Avery sees only Update Report with one match out of four owned tasks
    And Blair sees only Board Report with one match out of one owned task
    When Blair replaces "report" with "update"
    Then Blair has zero matches out of one owned task and sees "No matching tasks"
    When Casey searches for "report" with Completed and High
    Then Casey has no matches or owned tasks and sees "No tasks yet"

  @FEAT-002 @FAC-003
  Scenario: Failed and signed-out searches do not disclose private information
    Given Avery successfully searches for "report" with Completed and High selected
    And task storage is temporarily unavailable for Avery's next search
    When Avery repeats the same search
    Then the task service returns a generic unavailable error
    And the service response, workspace error and recorded search diagnostics omit the search words and task titles and descriptions
    When Avery signs out and task results are requested again
    Then the request is denied without revealing any tasks or counts

  @FEAT-002 @FAC-004
  Scenario: Search and recovery fit on approved mobile and desktop screens
    Given Avery opens the workspace at each approved mobile and desktop size
    When Avery searches for "report" with Completed and High
    Then Avery can read Update Report and reach the search and filter controls
    When Avery changes the title search to "travel agenda"
    Then the no-match message and Clear all remain readable and usable without clipping or horizontal scrolling
    When Avery chooses Clear all
    Then the full list returns without horizontal scrolling or clipped controls

  @FEAT-002 @FAC-004
  Scenario: Keyboard users can change and clear restrictions and receive feedback
    Given Avery opens the workspace on an approved desktop setup
    When Avery uses only the keyboard to search for "travel agenda" and select Completed and High
    Then focus is visible throughout and the search, status, priority and clear controls have meaningful labels
    And the no-match feedback is announced or otherwise available through the approved accessibility setup
    When Avery removes the priority restriction using the keyboard
    Then the title search and Completed remain selected and focus returns to the priority control
    When Avery activates Clear all using the keyboard
    Then focus returns to title search and feedback indicates that all four tasks are shown

  @FEAT-002 @FAC-005
  Scenario: Completing or reopening a task refreshes results without clearing criteria
    Given Avery is searching for "report" with Active and High selected
    When Avery completes Draft Report
    Then Draft Report disappears and "report", Active and High remain selected
    When Avery switches to Completed
    Then Draft Report and Update Report are shown
    When Avery reopens Draft Report
    Then only Update Report is shown and "report", Completed and High remain selected

  @FEAT-002 @FAC-005
  Scenario: Renaming a matching task refreshes results under the same criteria
    Given Avery is searching for "report" with Completed and High selected
    When Avery renames Update Report to Update Summary
    Then the list says "No matching tasks" and "report", Completed and High remain selected

  @FEAT-002 @FAC-005
  Scenario: Deleting a matching task refreshes results under the same criteria
    Given Avery is searching for "report" with Completed and High selected
    When Avery confirms deletion of Update Report
    Then the list says "No matching tasks" and "report", Completed and High remain selected

  @FEAT-002 @FAC-005
  Scenario: A slow search cannot replace the results of a newer search
    Given Avery's search for "report" with Completed and High is still waiting for results
    When Avery changes the title search to "invoices" and Reconcile Invoices appears
    And the results of the earlier search arrive afterward
    Then only Reconcile Invoices remains visible under "invoices", Completed and High

  @FEAT-002 @FAC-005
  Scenario: A slow search cannot show the previous account's tasks
    Given Avery's search for "report" with Completed and High is still waiting for results
    When Avery signs out and Blair signs in and sees Board Report
    And Avery's earlier results arrive afterward
    Then Blair still sees only Board Report and no results or counts from Avery

  @FEAT-002 @FAC-006
  Scenario: Staging list workload is assessed against approved operational targets
    Given the staging candidate and the workload, task volume per user, concurrency and latency target are approved
    When operators run unfiltered lists, searches for "report" with Completed and High together, common "report" searches and unmatched "travel agenda" searches
    Then the evidence records the workload and observation point, verifies owned results and counts, and reports errors and timeouts
    And the observed latency at the approved percentile is compared with the approved threshold by workload shape and for the overall mix

  @FEAT-002 @FAC-006
  Scenario: Staff task-finding time is compared with a pre-switch baseline
    Given the staff sample, comparable prompts, timing protocol and minimum improvement are agreed before app testing
    And staff were timed using their current tools before switching to the app
    When staff use the app to find tasks under the same protocol using the comparable prompts
    Then the separately documented staff comparison checks correct task identification and compares the agreed timing measure with the baseline and approved improvement target
