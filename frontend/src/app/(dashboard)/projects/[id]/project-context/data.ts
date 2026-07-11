export type ContextContent = { title: string; body: string };

export const contextPages: Record<string, ContextContent> = {
  "file-structure": {
    title: "File Structure",
    body: "The project follows a modular monorepo layout with separate frontend and backend applications. The frontend is organized by route groups under the app directory, with shared components in a components folder and API communication centralized in a single lib/api.ts client. The backend follows the NestJS feature-module pattern where each domain (auth, users, github, repositories) lives in its own folder with its own module, service, and controller.",
  },
  "tech-stack": {
    title: "Tech Stack",
    body: "This project is built with a modern technology stack designed for scalability and developer productivity. The frontend leverages Next.js with React and TypeScript, styled using Tailwind CSS. The backend runs on NestJS with TypeORM connected to a PostgreSQL database. Communication between services is handled through RESTful APIs with JWT-based authentication.",
  },
  "third-party-libraries": {
    title: "Third Party Libraries",
    body: "The project integrates several key third-party libraries. HeroUI provides the component library for consistent UI design. Octokit handles GitHub API interactions for repository management and synchronization. Passport.js manages authentication strategies including JWT and GitHub OAuth. Prism React Renderer powers syntax highlighting in code blocks throughout the application.",
  },
};

export type Feature = { id: string; label: string; body: string };

export const features: Feature[] = [
  {
    id: "authentication",
    label: "Authentication",
    body: "The Authentication feature handles user registration, login, and session management. It supports email/password authentication as well as GitHub OAuth for streamlined developer onboarding. JWT tokens are issued upon successful authentication and validated on each subsequent API request.",
  },
  {
    id: "dashboard",
    label: "Dashboard",
    body: "The Dashboard feature serves as the central hub for users after login. It provides an overview of active projects, recent activity, and quick access to frequently used features. The dashboard aggregates data from multiple features to present a unified view of the user's work.",
  },
  {
    id: "user-management",
    label: "User Management",
    body: "The User Management feature provides tools for managing user profiles, roles, and permissions. Administrators can create and manage user accounts, assign role-based permissions, and monitor user activity across the platform.",
  },
];
