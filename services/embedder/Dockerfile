FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY . .
# Bakes the model into the image (scripts/fetch_model.py needs the onnx package).
RUN python scripts/fetch_model.py
ENV PORT=8080
EXPOSE 8080
CMD ["python", "server.py"]
