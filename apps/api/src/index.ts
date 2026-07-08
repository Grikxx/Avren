import express , {Request,Response} from 'express';


const app = express();
const PORT = process.env.PORT || 5001;

app.get('/', (req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});