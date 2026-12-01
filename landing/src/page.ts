// Entry of the static pages (privacidad): the shared styles and the repo link.
import './styles.css';

const repoLink = document.getElementById('repo-link') as HTMLAnchorElement | null;
if (repoLink !== null && __REPO_URL__ !== '') repoLink.href = __REPO_URL__;
