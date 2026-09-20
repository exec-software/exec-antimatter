import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from '../privateState';

interface StoredProject {
  id: string;
  name: string;
  root: string;
  createdAt: number;
}

interface ProjectFile {
  version: 1;
  projects: StoredProject[];
}

export interface RemoteProjectSummary {
  id: string;
  name: string;
}

const canonicalDirectory = (path: string): string => {
  const absolute = resolve(path);
  if (!existsSync(absolute)) throw new Error('The selected remote project does not exist.');
  const entry = lstatSync(absolute);
  if (!entry.isDirectory() || entry.isSymbolicLink()) {
    throw new Error('A remote project must be an existing, non-symlink directory.');
  }
  return realpathSync(absolute);
};

/** Host-private project roots; public callers receive only opaque IDs and display names. */
export class RemoteProjectCatalog {
  private cache: ProjectFile | null = null;

  constructor(
    private readonly path: string,
    private readonly now: () => number = Date.now,
    private readonly id: () => string = randomUUID
  ) {}

  ensure(root: string, preferredName?: string): RemoteProjectSummary {
    const canonical = canonicalDirectory(root);
    const current = this.read();
    const existing = current.projects.find((project) => project.root === canonical);
    if (existing) return this.public(existing);

    const project: StoredProject = {
      id: this.id(),
      name: this.cleanName(preferredName || basename(canonical) || 'Project'),
      root: canonical,
      createdAt: this.now(),
    };
    this.write({ version: 1, projects: [...current.projects, project] });
    return this.public(project);
  }

  list(): RemoteProjectSummary[] {
    return this.read().projects.map((project) => this.public(project));
  }

  findByRoot(root: string): RemoteProjectSummary | null {
    const canonical = canonicalDirectory(root);
    const project = this.read().projects.find((candidate) => candidate.root === canonical);
    return project ? this.public(project) : null;
  }

  resolve(projectId: string): { id: string; name: string; root: string } | null {
    const project = this.read().projects.find((candidate) => candidate.id === projectId);
    if (!project) return null;
    // Re-check at use time. A project directory can be replaced after enrollment.
    const root = canonicalDirectory(project.root);
    if (root !== project.root) throw new Error('The remote project identity changed on disk.');
    return { id: project.id, name: project.name, root };
  }

  remove(projectId: string): boolean {
    const current = this.read();
    const projects = current.projects.filter((project) => project.id !== projectId);
    if (projects.length === current.projects.length) return false;
    this.write({ version: 1, projects });
    return true;
  }

  private cleanName(value: string): string {
    const name = value.trim();
    if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) {
      throw new Error('Remote project names must be between 1 and 120 printable characters.');
    }
    return name;
  }

  private public(project: StoredProject): RemoteProjectSummary {
    return { id: project.id, name: project.name };
  }

  private read(): ProjectFile {
    if (this.cache) return this.cache;
    const ownsDirectory = migratePrivateDirectory(dirname(this.path));
    if (!existsSync(this.path)) return (this.cache = { version: 1, projects: [] });
    if (ownsDirectory) migratePrivateFile(this.path);
    try {
      const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as ProjectFile;
      this.cache = parsed?.version === 1 && Array.isArray(parsed.projects) ? parsed : { version: 1, projects: [] };
    } catch (error) {
      console.error('[remote] project catalog unreadable:', error);
      this.cache = { version: 1, projects: [] };
    }
    return this.cache;
  }

  private write(next: ProjectFile): void {
    writePrivateFileAtomic(this.path, `${JSON.stringify(next, null, 2)}\n`);
    this.cache = next;
  }
}
