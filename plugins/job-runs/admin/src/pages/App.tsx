import { Page } from '@strapi/strapi/admin';
import { Route, Routes } from 'react-router-dom';

import { JobDetailPage } from './JobDetailPage';
import { JobsListPage } from './JobsListPage';
import { RunDetailPage } from './RunDetailPage';

/** The plugin's pages, under `/plugins/job-runs` (spec §12). */
const App = () => (
  <Routes>
    <Route index element={<JobsListPage />} />
    <Route path="jobs/:name" element={<JobDetailPage />} />
    <Route path="runs/:runId" element={<RunDetailPage />} />
    <Route path="*" element={<Page.Error />} />
  </Routes>
);

export default App;
