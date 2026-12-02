// Serveur local : l'API sur une base PGlite en mémoire, et (sauf --api-seule) les fichiers de dist/.
// Usage : tsx scripts/serveur-local.ts [--port 8788] [--api-seule]
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { traiterRequete } from '../serveur/routeur';
import { creerBasePglite } from '../serveur/test/basePglite';

export interface OptionsServeurLocal {
  port: number;
  apiSeule?: boolean;
  codeInscription?: string;
}

const DOSSIER_DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// L'URL suit l'en-tête Host : derrière le proxy Vite, le contrôle d'Origin compare avec l'adresse du navigateur.
function versRequete(req: IncomingMessage): Request {
  const entetes = new Headers();
  for (const [nom, valeur] of Object.entries(req.headers)) {
    if (valeur !== undefined) entetes.set(nom, Array.isArray(valeur) ? valeur.join(', ') : valeur);
  }
  const methode = req.method ?? 'GET';
  const avecCorps = methode !== 'GET' && methode !== 'HEAD';
  return new Request(new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`), {
    method: methode,
    headers: entetes,
    ...(avecCorps ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
  } as RequestInit);
}

async function envoyer(res: ServerResponse, rep: Response): Promise<void> {
  const entetes: Record<string, string | string[]> = {};
  rep.headers.forEach((valeur, nom) => {
    if (nom !== 'set-cookie') entetes[nom] = valeur;
  });
  const cookies = rep.headers.getSetCookie();
  if (cookies.length > 0) entetes['set-cookie'] = cookies;
  res.writeHead(rep.status, entetes);
  res.end(Buffer.from(await rep.arrayBuffer()));
}

async function lireFichier(chemin: string): Promise<Buffer | null> {
  try {
    if (!(await stat(chemin)).isFile()) return null;
    return await readFile(chemin);
  } catch {
    return null;
  }
}

async function servirStatique(chemin: string, res: ServerResponse): Promise<void> {
  const relatif = normalize(decodeURIComponent(chemin)).replace(/^([/\\])+/, '');
  const complet = resolve(join(DOSSIER_DIST, relatif));
  const dansDist = complet === DOSSIER_DIST || complet.startsWith(DOSSIER_DIST + sep);
  let fichier = dansDist ? await lireFichier(complet) : null;
  let cible = complet;
  if (!fichier) {
    // Repli SPA : toute adresse de l'application est servie par index.html.
    cible = join(DOSSIER_DIST, 'index.html');
    fichier = await lireFichier(cible);
  }
  if (!fichier) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable (lancer « npm run build » avant).');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(cible)] ?? 'application/octet-stream' }).end(fichier);
}

export async function demarrerServeurLocal(
  options: OptionsServeurLocal,
): Promise<{ url: string; fermer(): Promise<void> }> {
  const base = await creerBasePglite();
  const codeInscription = options.codeInscription ?? process.env.SYNCHRO_CODE_INSCRIPTION ?? 'code-local';

  const serveur = createServer((req, res) => {
    void (async () => {
      try {
        const chemin = new URL(req.url ?? '/', 'http://local').pathname;
        if (chemin === '/api' || chemin.startsWith('/api/')) {
          const rep = await traiterRequete(versRequete(req), { base, codeInscription, maintenant: () => new Date() });
          await envoyer(res, rep);
        } else if (options.apiSeule) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable.');
        } else {
          await servirStatique(chemin, res);
        }
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    })();
  });

  await new Promise<void>((ok, ko) => {
    serveur.once('error', ko);
    serveur.listen(options.port, '127.0.0.1', ok);
  });
  const { port } = serveur.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    async fermer() {
      serveur.closeAllConnections();
      await new Promise<void>((ok) => serveur.close(() => ok()));
      await base.fermer();
    },
  };
}

function lireArguments(argv: string[]): OptionsServeurLocal {
  const i = argv.indexOf('--port');
  const port = i >= 0 ? Number(argv[i + 1]) : 8788;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port invalide.');
  return { port, apiSeule: argv.includes('--api-seule') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = lireArguments(process.argv.slice(2));
  const { url } = await demarrerServeurLocal(options);
  console.log(`Serveur local : ${url}${options.apiSeule ? ' (API seule)' : ''}`);
}
