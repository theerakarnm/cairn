/**
 * A GitHub repo as `owner/name`, already lowercase. GitHub owners are letters, digits and single inner dashes;
 * repo names are letters, digits, `.`, `_` and `-`, but never `.` or `..`.
 */
export const GITHUB_REPO_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}\/(?!\.\.?$)[a-z0-9._-]{1,100}$/;
