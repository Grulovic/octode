"""Add only named disposable fixtures to the stopped Search Check profile."""
import json
import sqlite3
import time
from pathlib import Path

profile = Path.home() / 'Library/Application Support/dev.octode.searchcheck/octode.sqlite'
fixture = Path('/private/tmp/octode-refactor-1-fixture')
fixture.mkdir(exist_ok=True)
(fixture / 'sample.ts').write_text('export const refactorFixture = "Disposable native QA";\n')
database = fixture / 'large-list.sqlite'
with sqlite3.connect(database) as db:
    for index in range(1200):
        db.execute(f'CREATE TABLE IF NOT EXISTS qa_table_{index:04d} (id INTEGER PRIMARY KEY, name TEXT)')
    db.executemany('INSERT OR IGNORE INTO qa_table_0000(id,name) VALUES(?,?)', [(i, f'Fixture row {i}') for i in range(450)])

with sqlite3.connect(profile) as db:
    project_id = '2b84c3a8-2418-4eb9-a798-22cbcb754e5e'
    # Repair only the original disposable fixture's invalid test ID, if present.
    for table, column in [('projects', 'id'), ('tool_documents', 'project_id'), ('workspace_state', 'project_id')]:
        db.execute(f'UPDATE {table} SET {column}=? WHERE {column}=?', (project_id, 'refactor-1-qa'))
    db.execute('INSERT OR IGNORE INTO projects VALUES(?,?,?,?)', (project_id, 'Refactor 1 QA', json.dumps([str(fixture)]), int(time.time())))
    connection = dict(id='refactor-db', name='Large sidebar QA', engine='sqlite', host='127.0.0.1', port=5432, database='', username='', password=dict(id='refactor-empty', value='', secret=True), file=str(database), tls='disable', readOnly=True, sshId='')
    db.execute('INSERT OR IGNORE INTO tool_documents VALUES(?,?,?)', (project_id, 'database', json.dumps(dict(version=1, connections=[connection], queries=[]))))
    state = dict(version=1, tool='code', openFiles=[str(fixture/'sample.ts')], activeFile=str(fixture/'sample.ts'), activeRoot=str(fixture), terminalVisible=False)
    db.execute('INSERT OR IGNORE INTO workspace_state VALUES(?,?)', (project_id, json.dumps(state)))
    db.execute('INSERT OR IGNORE INTO global_notes VALUES(?,?,?)', ('refactor-1-note', 'Refactor 1 QA.md', '# Disposable note\n\nCheck draft retention and undo.\n'))
print('Added Refactor 1 QA project, read-only 1,200-table SQLite connection, 450 fixture rows, and one disposable Note to Search Check only.')
