// Serveur MCP « test-watcher » : prévient Claude Code quand les tests cassent.
// Il surveille les fichiers .js du projet, relance les tests à chaque
// sauvegarde et émet les événements MCP tests.failed et tests.passed.

import { execFile } from 'node:child_process';
import { watch } from 'node:fs';

import { McpServer } from '@modelcontextprotocol/server';
import { EventsExtension } from '@modelcontextprotocol/server/ext/events';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as zod from 'zod/v4';

// Les messages de suivi vont sur stderr : stdout est réservé au protocole MCP.
const log = (...args: unknown[]) => console.error('[test-watcher]', ...args);

// ---------------------------------------------------------------------------
// 1. Lancer les tests et lire le résultat
// ---------------------------------------------------------------------------
type Resultat = { 
    ok: boolean;
    reussis: number;
    echoues: number;
    testsEnEchec: string[];
    sortie: string
};

function lancerTests(): Promise<Resultat> {
    return new Promise(fin => {
        execFile(process.execPath, ['--test', '--test-reporter=tap', '*.test.js'], (erreur, stdout, stderr) => {
            const sortie = stdout + stderr;
            const reussis = Number(/^# pass (\d+)/m.exec(sortie)?.[1] ?? 0);
            const echoues = Number(/^# fail (\d+)/m.exec(sortie)?.[1] ?? (erreur ? 1 : 0));
            const testsEnEchec = [...sortie.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map(m => m[1]!.trim());
            fin({ 
                ok: !erreur && echoues === 0,
                reussis,
                echoues,
                testsEnEchec,
                sortie: sortie.slice(-4000)
            });
        });
    });
}

// ---------------------------------------------------------------------------
// 2. Déclarer les événements que Claude pourra suivre
// ---------------------------------------------------------------------------
const evenements = new EventsExtension({ getPrincipal: () => null }); // stdio : pas d'utilisateur connecté

const testsFailed = evenements.registerEvent('tests.failed', {
    emitOnly: true, // c'est nous qui envoyons l'événement, avec emit()
    description: 'Les tests viennent d’échouer après une sauvegarde. Contient le fichier modifié, les tests en échec et la sortie des tests.',
    payloadSchema: zod.object({
        fichier: zod.string(),
        echoues: zod.number().int(),
        testsEnEchec: zod.array(zod.string()),
        sortie: zod.string(),
    }),
});

const testsPassed = evenements.registerEvent('tests.passed', {
    emitOnly: true,
    description: 'Les tests repassent au vert après avoir échoué.',
    payloadSchema: zod.object({ 
        fichier: zod.string(),
        reussis: zod.number().int()
    }),
});

// ---------------------------------------------------------------------------
// 3. Surveiller les fichiers et envoyer les alertes
// ---------------------------------------------------------------------------
let dernierOk: boolean | null = null;
let minuterie: NodeJS.Timeout | undefined;

async function apresSauvegarde(fichier: string) {
    const tests = await lancerTests();
    log(`${fichier} → ${tests.ok ? 'VERT' : 'ROUGE'} (${tests.reussis} ok, ${tests.echoues} en échec)`);

    if (!tests.ok) {
        await testsFailed.emit({ 
            data: { 
                fichier,
                echoues: tests.echoues,
                testsEnEchec: tests.testsEnEchec,
                sortie: tests.sortie 
            }
        });
    } else if (dernierOk === false) {
        await testsPassed.emit({
            data: { 
                fichier,
                reussis: tests.reussis
            }
        });
    }
    dernierOk = tests.ok;
}

// On surveille seulement la racine du projet (pas node_modules ni vendor).
watch('.', (_type, nom) => {
    if (!nom || !nom.endsWith('.js')) return;
    clearTimeout(minuterie); // un éditeur écrit parfois plusieurs fois : on attend 300 ms
    minuterie = setTimeout(
        () => void apresSauvegarde(nom), 300
    );
});

// État de départ, pour n'annoncer « repasse au vert » qu'après un échec.
void lancerTests().then(test => {
    dernierOk = test.ok;
    log(`état initial : ${test.ok ? 'VERT' : 'ROUGE'}`);
     if (!test.ok) log(test.sortie);
});

// ---------------------------------------------------------------------------
// 4. Démarrer le serveur MCP
// ---------------------------------------------------------------------------
function creerServeur(): McpServer {
    const serveur = new McpServer(
        { 
            name: 'test-watcher',
            version: '1.0.0' 
        }, { 
            extensions: [evenements] 
        }
    );

    // Un outil classique, pour comparer : ici c'est Claude qui demande.
    serveur.registerTool(
        'run_tests',
        { 
            description: 'Lance les tests maintenant et renvoie le résultat.',
            inputSchema: zod.object({})
        },
        async () => {
            const tests = await lancerTests();
            return { 
                content: [
                    { 
                        type: 'text',
                        text: `${tests.reussis} ok, ${tests.echoues} en échec\n\n${tests.sortie}` 
                    }
                ]
            };
        },
    );
    return serveur;
}

serveStdio(creerServeur);
log('serveur MCP prêt');