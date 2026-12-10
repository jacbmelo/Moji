## MODIFIED Requirements

### Requirement: Reopen files
The system SHALL reopen, on launch, the tabs that were open when it was last closed, each in the window it was in, in the same order and with the same active tab.

#### Scenario: Reopen open files
- **WHEN** reopening files is enabled (the default) and the user relaunches the application
- **THEN** every file that was open is read again from disk, together with recovered untitled documents and files with unsaved changes, in their previous windows and order

#### Scenario: Recovery drafts outside the saved windows
- **WHEN** a recovery draft exists that no saved window lists
- **THEN** it is restored in the first restored window, so no draft is lost and none is restored twice

#### Scenario: Reopening disabled
- **WHEN** reopening files is disabled
- **THEN** only documents with recovery drafts (untitled documents and files with unsaved changes) are restored, each in its previous window, and windows left with no documents are not recreated

#### Scenario: Missing file
- **WHEN** a file without unsaved changes no longer exists at launch
- **THEN** it is skipped and removed from the recent files
