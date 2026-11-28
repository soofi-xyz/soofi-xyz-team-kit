import json, os, subprocess, csv, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from build import elephant_dir, persist_graph, people
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from persist import post
res = json.load(open('resolved.json')); E = os.environ.get('ELEPHANT_CLI', 'elephant-cli')
summary = {}
for c, x in res.items():
    r = json.load(open(f"out/{c}/{x['instrument']}.json"))
    elephant_dir(r, f'groups/{c}')
    subprocess.run([E, 'validate', f'groups/{c}', '--output-csv', f'groups/{c}.errors.csv'], capture_output=True)
    errs = sorted({row['error_path'].split('/')[-1] + ': ' + row['error_message'] for row in csv.DictReader(open(f'groups/{c}.errors.csv'))})
    g = persist_graph(r, x['property']['id']); json.dump(g, open(f'groups/{c}.persist.json', 'w'))
    s, b = post('validate', g)
    summary[c] = {'elephant_cli_errors': errs, 'persist_validate': [s, b.get('data', b)], 'persons': [p['first'] + ' ' + p['last'] for p in people(r)]}
    print(c, '| elephant-cli:', errs or 'PASS', '| persist validate:', s, json.dumps(b.get('data', b))[:200], '| persons', summary[c]['persons'])
json.dump(summary, open('validate-summary.json', 'w'), indent=1)
