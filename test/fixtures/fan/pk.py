from fastapi import FastAPI, Response, UploadFile
import os

app = FastAPI()


def upload(f: UploadFile):
    return Response(os.getcwd())
