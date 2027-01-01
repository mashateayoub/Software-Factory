CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT);
CREATE TABLE loans (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members (id),
  title TEXT NOT NULL,
  due_on TEXT NOT NULL,
  returned_on TEXT
);
CREATE INDEX loans_by_member ON loans (member_id);
