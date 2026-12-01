Feature: FEAT-000 Application Foundation

  @FEAT-000 @FAC-001
  Scenario: The entry and public liveness response share one secure origin
    Given the built application is deployed at the configured public HTTPS origin
    When a visitor without credentials requests GET / and GET /health at that origin
    Then both requests succeed without leaving that HTTPS origin
    And the entry returns the application document
    And the health response is JSON that reports only that the service is up
    And it contains no identity, task, credential, or internal diagnostic details

  @FEAT-000 @FAC-002
  Scenario: A failed required check blocks promotion
    Given the release candidate fails a required check and has no other release blockers
    When promotion is requested
    Then the release gate reports the failed check and no production deployment starts

  @FEAT-000 @FAC-002
  Scenario: A High finding blocks promotion
    Given the candidate has a High security finding and no other release blockers
    When promotion is requested
    Then the release gate reports the High finding and no production deployment starts

  @FEAT-000 @FAC-002
  Scenario: A Critical finding blocks promotion
    Given the candidate has a Critical security finding and no other release blockers
    When promotion is requested
    Then the release gate reports the Critical finding and no production deployment starts

  @FEAT-000 @FAC-002
  Scenario: A missing software bill of materials blocks promotion
    Given the candidate has no published software bill of materials and no other release blockers
    When promotion is requested
    Then the release gate reports the missing bill of materials and no production deployment starts

  @FEAT-000 @FAC-002
  Scenario: Missing approval blocks a verified candidate
    Given the candidate has passed verification in isolated staging but has no production approval
    When promotion is requested
    Then the release gate reports the missing approval and no production deployment starts

  @FEAT-000 @FAC-002
  Scenario: The approved staging artifact is promoted unchanged
    Given all required checks passed and the candidate has a published software bill of materials
    And the candidate passed verification in isolated staging with no High or Critical findings
    And the designated approver authorized that exact artifact for production
    When the approved candidate is promoted
    Then deployment evidence shows production received the same artifact verified in staging
    And the artifact was not rebuilt for production

  @FEAT-000 @FAC-003
  Scenario: Staging records uptime and delivers a probe failure alert
    Given staging probes use the approved observation point, cadence, and measurement window
    And the approved alert rule and support recipient are configured
    When scheduled liveness probes run and a controlled failure triggers the alert rule
    Then staging records the window, scheduled and successful probe counts, and uptime percentage
    And the evidence shows the failure alert reached the designated support recipient

  @FEAT-000 @FAC-003
  Scenario: A compatible application rollback preserves valid writes
    Given a candidate running in staging has saved a valid task and the prior build supports the current schema
    When support rolls back to the prior known-good build without restoring the database
    Then the prior build is serving against the unchanged schema
    And the saved task is still readable and new valid writes still succeed

  @FEAT-000 @FAC-003
  Scenario: An isolated restore meets the approved recovery objectives
    Given an approved recovery configuration and a backup containing synthetic task and account data
    And a task was deleted and access was revoked after the backup was taken
    When support restores the backup to an isolated environment and reconciles those changes
    Then recorded data loss and time to usable service are within the approved recovery limits
    And the original owner can read the retained task but a different owner cannot read that same task
    And revoked access stays revoked and the deleted task does not reappear
    And the rehearsal stays isolated from users without overwriting the live database

  @FEAT-000 @FAC-003
  Scenario: Pending ownership verification blocks exposure
    Given a backup has been restored to an isolated environment within the approved recovery limits
    And revocation and deletion checks have passed but ownership verification is pending
    When exposure is requested
    Then the restored data remains inaccessible to users and the live database is unchanged

  @FEAT-000 @FAC-003
  Scenario: Pending revocation verification blocks exposure
    Given a backup has been restored to an isolated environment within the approved recovery limits
    And ownership and deletion checks have passed but revocation verification is pending
    When exposure is requested
    Then the restored data remains inaccessible to users and the live database is unchanged

  @FEAT-000 @FAC-003
  Scenario: Pending deletion verification blocks exposure
    Given a backup has been restored to an isolated environment within the approved recovery limits
    And ownership and revocation checks have passed but deletion verification is pending
    When exposure is requested
    Then the restored data remains inaccessible to users and the live database is unchanged
