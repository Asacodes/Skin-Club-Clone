import { Switch, Route, Router as WouterRouter } from "wouter";
import SkinClubPage from "@/pages/SkinClubPage";

function Router() {
  return (
    <Switch>
      <Route path="/" component={SkinClubPage} />
    </Switch>
  );
}

function App() {
  return (
    <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <Router />
    </WouterRouter>
  );
}

export default App;
