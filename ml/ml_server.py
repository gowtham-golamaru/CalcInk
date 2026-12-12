from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pix2text import Pix2Text
import io
from PIL import Image

app = FastAPI()

# Allow CORS so the React app can talk to it
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

print("Loading pix2text model...")
# Using the fast Math Formula Recognition model we already downloaded
p2t = Pix2Text.from_config(analyzer_config=dict(model_name='mfd'))
print("Model loaded and ready!")

@app.post("/predict")
async def predict(file: UploadFile = File(...)):
    try:
        contents = await file.read()
        image = Image.open(io.BytesIO(contents)).convert("RGB")
        
        # Recognize math
        result = p2t.recognize_formula(image)
        return {"latex": result}
    except Exception as e:
        return {"error": str(e)}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
