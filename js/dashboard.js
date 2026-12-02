  const newsQuery = query(collection(db, 'company_news'));
  const projectsQuery = query(collection(db, 'company_projects'));

  newsUnsubscribe = onSnapshot(newsQuery, (snapshot) => {
    firestoreNews = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((item) => item.companyId === companyId)
      .sort((a, b) => getHistoryTimestamp(b) - getHistoryTimestamp(a));
    const merged = mergeHistoryRecords(companyNews, firestoreNews);
    renderHistoryList('company-news-list', merged, 'No hay noticias publicadas para esta empresa.');
  }, (error) => {
    renderHistoryList('company-news-list', companyNews, `No se pudo cargar el historial de noticias: ${error.message}`);
  });

  projectsUnsubscribe = onSnapshot(projectsQuery, (snapshot) => {
    firestoreProjects = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((item) => item.companyId === companyId)
      .sort((a, b) => getHistoryTimestamp(b) - getHistoryTimestamp(a));
    const merged = mergeHistoryRecords(companyProjects, firestoreProjects);
    renderHistoryList('company-projects-list', merged, 'No hay proyectos publicados para esta empresa.');
  }, (error) => {
    renderHistoryList('company-projects-list', companyProjects, `No se pudo cargar el historial de proyectos: ${error.message}`);
  });
