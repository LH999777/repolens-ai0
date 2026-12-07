import type { AnalysisResponse } from '../types';

export function buildArchitectureMarkdown(data: AnalysisResponse): string {
  const { repo, analysis } = data;
  const lines: string[] = [];

  lines.push(`# ${analysis.project_name} — Architecture Overview`);
  lines.push('');
  lines.push(`> ${analysis.one_liner}`);
  lines.push('');
  lines.push(
    `- **Repository**: [${repo.fullName}](${repo.htmlUrl})`,
    `- **Primary Language**: ${repo.language}`,
    `- **Default Branch**: \`${repo.defaultBranch}\``,
    `- **Analyzed With**: RepoLens AI (\`${data.model}\`) on ${new Date(data.analyzedAt).toLocaleString()}`,
  );
  lines.push('');

  lines.push('## Architecture Summary');
  lines.push('');
  lines.push(analysis.architecture_summary.trim());
  lines.push('');

  lines.push('## System Architecture Diagram');
  lines.push('');
  lines.push('```mermaid');
  lines.push(analysis.mermaid_diagram.trim());
  lines.push('```');
  lines.push('');

  if (analysis.tech_stack.length > 0) {
    lines.push('## Tech Stack');
    lines.push('');
    lines.push('| Technology | Category | Role |');
    lines.push('| --- | --- | --- |');
    for (const item of analysis.tech_stack) {
      const safeName = item.name.replace(/\|/g, '\\|');
      const safeCat = item.category.replace(/\|/g, '\\|');
      const safeRole = item.role.replace(/\|/g, '\\|');
      lines.push(`| ${safeName} | ${safeCat} | ${safeRole} |`);
    }
    lines.push('');
  }

  if (analysis.execution_flow.length > 0) {
    lines.push('## Execution Flow');
    lines.push('');
    analysis.execution_flow.forEach((step, index) => {
      lines.push(`${index + 1}. ${step}`);
    });
    lines.push('');
  }

  if (analysis.key_files.length > 0) {
    lines.push('## Key Files');
    lines.push('');
    lines.push('| Path | Complexity | Purpose |');
    lines.push('| --- | --- | --- |');
    for (const file of analysis.key_files) {
      const safePath = file.path.replace(/\|/g, '\\|');
      const safePurpose = file.purpose.replace(/\|/g, '\\|');
      lines.push(`| \`${safePath}\` | ${file.complexity} | ${safePurpose} |`);
    }
    lines.push('');
  }

  if (analysis.setup_commands.length > 0) {
    lines.push('## Local Setup Commands');
    lines.push('');
    lines.push('```bash');
    analysis.setup_commands.forEach((cmd) => lines.push(cmd));
    lines.push('```');
    lines.push('');
  }

  if (analysis.onboarding_tips.length > 0) {
    lines.push('## Onboarding Tips');
    lines.push('');
    analysis.onboarding_tips.forEach((tip) => {
      lines.push(`- ${tip}`);
    });
    lines.push('');
  }

  return lines.join('\n');
}

export function downloadArchitectureMarkdown(data: AnalysisResponse): void {
  const markdown = buildArchitectureMarkdown(data);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeRepo = data.repo.repo.replace(/[^a-zA-Z0-9._-]/g, '-');
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeRepo}-ARCHITECTURE.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
