# Answers of GitHub and Jira for the tickets board

Written by hand in the shapes the two document, with invented names; nothing here was taken from a real account. `tests/ticket-board.test.ts` answers the board's requests with them.

- `github-*.json`: GraphQL `repository { issues }` (docs.github.com, GraphQL reference: `Repository.issues`, `IssueConnection`, `Issue`), two pages of open issues, the closed ones, an answer with an error beside its data, and a repository the login cannot see.
- `jira-*.json`: `GET /rest/api/3/search/jql` (developer.atlassian.com, Jira Cloud REST v3: `SearchAndReconcileResults`), two pages of unfinished issues (`nextPageToken` only on the first), the finished ones, and a filter Jira refuses.
